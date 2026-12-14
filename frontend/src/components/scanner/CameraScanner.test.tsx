import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { CameraScanner, type CameraScannerProps } from './CameraScanner';
import { RESCAN_COOLDOWN_MS } from './cameraAccess';
import type { DecodedBarcode, FrameDecoder } from './frameDecoder';

function renderScanner(props: CameraScannerProps) {
  return render(
    <CameraScanner {...props} />,
  );
}

function setPageVisibility(state: DocumentVisibilityState) {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => state === 'hidden' });
}

// A restart calls getUserMedia on a microtask. Waiting past that still finishes
// well before the scan loop's interval, so a missing reopen is visible.
async function settleCameraRestart() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 40));
  });
}

function installSecureCamera(getUserMedia: ReturnType<typeof vi.fn>) {
  Object.defineProperty(window, 'isSecureContext', { configurable: true, value: true });
  vi.stubGlobal('navigator', {
    ...navigator,
    mediaDevices: { getUserMedia },
  });
}

describe('CameraScanner', () => {
  const originalBarcodeDetector = window.BarcodeDetector;
  const originalSecure = window.isSecureContext;
  const originalPlay = HTMLMediaElement.prototype.play;

  afterEach(() => {
    if (originalBarcodeDetector === undefined) {
      delete window.BarcodeDetector;
    } else {
      window.BarcodeDetector = originalBarcodeDetector;
    }
    HTMLMediaElement.prototype.play = originalPlay;
    Object.defineProperty(window, 'isSecureContext', { configurable: true, value: originalSecure });
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    setPageVisibility('visible');
  });

  it('stays closed until the user opts in, and does not request a camera', () => {
    const getUserMedia = vi.fn();
    installSecureCamera(getUserMedia);

    renderScanner({ onScan: vi.fn() });

    expect(screen.getByRole('button', { name: 'Scan with camera' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Camera preview')).not.toBeInTheDocument();
    expect(getUserMedia).not.toHaveBeenCalled();
  });

  it('explains the HTTPS requirement and offers manual entry without opening a camera', () => {
    Object.defineProperty(window, 'isSecureContext', { configurable: true, value: false });
    const getUserMedia = vi.fn();
    vi.stubGlobal('navigator', { ...navigator, mediaDevices: { getUserMedia } });
    const onScan = vi.fn();
    renderScanner({ onScan });

    fireEvent.click(screen.getByRole('button', { name: 'Scan with camera' }));

    expect(screen.getByText(/secure connection \(https\)/i)).toBeInTheDocument();
    expect(getUserMedia).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('Type a barcode'), { target: { value: '0123456789012' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add scan' }));

    expect(onScan).toHaveBeenCalledWith('0123456789012');
  });

  it('does not call onScan when the typed barcode is blank', () => {
    Object.defineProperty(window, 'isSecureContext', { configurable: true, value: false });
    const onScan = vi.fn();
    renderScanner({ onScan });

    fireEvent.click(screen.getByRole('button', { name: 'Scan with camera' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add scan' }));

    expect(onScan).not.toHaveBeenCalled();
  });

  it('shows manual entry when no decoder is available and does not request a camera', async () => {
    const getUserMedia = vi.fn();
    installSecureCamera(getUserMedia);
    const createDecoder = vi.fn().mockResolvedValue(null);
    renderScanner({ onScan: vi.fn(), createDecoder });

    fireEvent.click(screen.getByRole('button', { name: 'Scan with camera' }));

    expect(await screen.findByText(/not supported in this browser/i)).toBeInTheDocument();
    expect(screen.getByLabelText('Type a barcode')).toBeInTheDocument();
    expect(getUserMedia).not.toHaveBeenCalled();
  });

  describe('when the camera cannot start', () => {
    beforeEach(() => {
      Object.defineProperty(window, 'isSecureContext', { configurable: true, value: true });
    });

    it('falls back to manual entry when permission is denied, and try again asks once more', async () => {
      const getUserMedia = vi.fn().mockRejectedValue(new DOMException('no', 'NotAllowedError'));
      vi.stubGlobal('navigator', { ...navigator, mediaDevices: { getUserMedia } });
      const decoder: FrameDecoder = { detect: vi.fn() };
      renderScanner({ onScan: vi.fn(), createDecoder: async () => decoder });

      fireEvent.click(screen.getByRole('button', { name: 'Scan with camera' }));

      expect(await screen.findByText(/camera access was denied/i)).toBeInTheDocument();
      expect(screen.getByLabelText('Type a barcode')).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

      await vi.waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(2));
    });

    it('closes the fallback and returns to the opt-in button', async () => {
      const getUserMedia = vi.fn().mockRejectedValue(new DOMException('missing', 'NotFoundError'));
      vi.stubGlobal('navigator', { ...navigator, mediaDevices: { getUserMedia } });
      renderScanner({ onScan: vi.fn(), createDecoder: async () => ({ detect: vi.fn() }) });

      fireEvent.click(screen.getByRole('button', { name: 'Scan with camera' }));
      expect(await screen.findByText(/no camera was found/i)).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Close' }));

      expect(screen.getByRole('button', { name: 'Scan with camera' })).toBeInTheDocument();
      expect(screen.queryByLabelText('Type a barcode')).not.toBeInTheDocument();
    });
  });

  describe('when the camera starts', () => {
    let getUserMedia: ReturnType<typeof vi.fn>;
    let stop: ReturnType<typeof vi.fn>;

    beforeEach(() => {
      Object.defineProperty(window, 'isSecureContext', { configurable: true, value: true });
      stop = vi.fn();
      const stream = { getTracks: () => [{ stop }] } as unknown as MediaStream;
      getUserMedia = vi.fn().mockResolvedValue(stream);
      vi.stubGlobal('navigator', {
        ...navigator,
        mediaDevices: {
          getUserMedia,
          enumerateDevices: vi.fn().mockResolvedValue([
            { kind: 'videoinput', deviceId: 'rear' },
            { kind: 'videoinput', deviceId: 'front' },
          ]),
        },
      });
      HTMLMediaElement.prototype.play = vi.fn().mockResolvedValue(undefined);
    });

    function decoderReturning(values: string[]): FrameDecoder {
      const queue = [...values];
      return {
        detect: vi.fn().mockImplementation(async () => {
          const next = queue.shift();
          return next === undefined ? [] : [code(next)];
        }),
      };
    }

    function code(value: string, extras: Partial<DecodedBarcode> = {}): DecodedBarcode {
      return { value, corners: [], frameWidth: 0, frameHeight: 0, ...extras };
    }

    it('does not auto-start after a manual camera session has stopped', async () => {
      const props = { onScan: vi.fn(), createDecoder: async () => decoderReturning([]) };
      const { rerender } = renderScanner(props);
      fireEvent.click(screen.getByRole('button', { name: 'Scan with camera' }));
      await vi.waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(1));
      fireEvent.click(screen.getByRole('button', { name: 'Stop camera' }));

      rerender(<CameraScanner {...props} autoStart />);
      await settleCameraRestart();

      expect(screen.getByRole('button', { name: 'Scan with camera' })).toBeVisible();
      expect(getUserMedia).toHaveBeenCalledTimes(1);
    });

    it('waits until the page is visible to auto-start', async () => {
      setPageVisibility('hidden');
      renderScanner({ autoStart: true, onScan: vi.fn(), createDecoder: async () => decoderReturning([]) });
      await settleCameraRestart();
      expect(getUserMedia).not.toHaveBeenCalled();

      act(() => {
        setPageVisibility('visible');
        document.dispatchEvent(new Event('visibilitychange'));
      });

      await vi.waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(1));
    });

    it('shows the preview and reports each distinct barcode', async () => {
      const onScan = vi.fn();
      renderScanner({ onScan, createDecoder: async () => decoderReturning(['111', '222']) });

      fireEvent.click(screen.getByRole('button', { name: 'Scan with camera' }));

      expect(await screen.findByLabelText('Camera preview')).toBeInTheDocument();
      // onScan runs in the same turn as setLastScan. React commits the label
      // on a later task (scheduler MessageChannel), while vi.waitFor polls on
      // a timer. Those timers line up with SCAN_INTERVAL_MS, so a poll can
      // observe the second callback while the DOM still says "Captured 111".
      // The label has to be part of the same retry or that poll resolves early.
      await vi.waitFor(() => {
        expect(onScan).toHaveBeenCalledTimes(2);
        expect(onScan).toHaveBeenNthCalledWith(1, '111');
        expect(onScan).toHaveBeenNthCalledWith(2, '222');
        expect(screen.getByText('Captured 222')).toBeInTheDocument();
      });
      expect(screen.queryByText(/scans automatically/i)).not.toBeInTheDocument();
      expect(document.querySelector('.camera-preview-flash')).not.toBeNull();
      expect(getUserMedia).toHaveBeenCalledWith({
        video: { facingMode: { ideal: 'environment' } },
        audio: false,
      });
    });

    it('ignores a repeat of the same barcode until the cooldown passes', async () => {
      let now = 10_000;
      vi.spyOn(Date, 'now').mockImplementation(() => now);
      let reads = 0;
      const detect = vi.fn().mockImplementation(async () => {
        reads += 1;
        if (reads >= 3) now = 10_000 + RESCAN_COOLDOWN_MS + 1;
        return [code('0123456789012')];
      });
      const onScan = vi.fn();
      renderScanner({ onScan, createDecoder: async () => ({ detect }) });

      fireEvent.click(screen.getByRole('button', { name: 'Scan with camera' }));

      await vi.waitFor(() => expect(onScan).toHaveBeenCalledTimes(2));
      expect(onScan).toHaveBeenNthCalledWith(1, '0123456789012');
      expect(onScan).toHaveBeenNthCalledWith(2, '0123456789012');
    });

    it('stops the camera tracks when the user closes the preview', async () => {
      renderScanner({ onScan: vi.fn(), createDecoder: async () => decoderReturning([]) });

      fireEvent.click(screen.getByRole('button', { name: 'Scan with camera' }));
      expect(await screen.findByLabelText('Camera preview')).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Stop camera' }));

      expect(stop).toHaveBeenCalled();
      expect(screen.getByRole('button', { name: 'Scan with camera' })).toBeInTheDocument();
      expect(screen.queryByLabelText('Camera preview')).not.toBeInTheDocument();
    });

    it('releases the camera when the scanner unmounts', async () => {
      const { unmount } = renderScanner({
        onScan: vi.fn(),
        createDecoder: async () => decoderReturning([]),
      });

      fireEvent.click(screen.getByRole('button', { name: 'Scan with camera' }));
      expect(await screen.findByLabelText('Camera preview')).toBeInTheDocument();

      unmount();

      expect(stop).toHaveBeenCalled();
    });

    it('switches to the other facing camera', async () => {
      renderScanner({ onScan: vi.fn(), createDecoder: async () => decoderReturning([]) });

      fireEvent.click(screen.getByRole('button', { name: 'Scan with camera' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Switch camera' }));

      await vi.waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(2));
      expect(getUserMedia).toHaveBeenLastCalledWith({
        video: { facingMode: { ideal: 'user' } },
        audio: false,
      });
    });

    it('asks for a tap when the preview cannot start playing on its own', async () => {
      HTMLMediaElement.prototype.play = vi.fn()
        .mockRejectedValueOnce(new DOMException('gesture', 'NotAllowedError'))
        .mockResolvedValue(undefined);
      renderScanner({ onScan: vi.fn(), createDecoder: async () => decoderReturning([]) });

      fireEvent.click(screen.getByRole('button', { name: 'Scan with camera' }));

      expect(await screen.findByRole('button', { name: 'Tap to start scanning' })).toBeInTheDocument();
      expect(stop).not.toHaveBeenCalled();

      fireEvent.click(screen.getByRole('button', { name: 'Tap to start scanning' }));

      expect(await screen.findByText(/scans automatically/i)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Tap to start scanning' })).not.toBeInTheDocument();
    });

    it('draws an outline around a barcode the detector locates', async () => {
      const located = code('111', {
        corners: [
          { x: 10, y: 20 },
          { x: 80, y: 20 },
          { x: 80, y: 50 },
          { x: 10, y: 50 },
        ],
        frameWidth: 200,
        frameHeight: 100,
      });
      const { container } = renderScanner({
        onScan: vi.fn(),
        createDecoder: async () => ({ detect: vi.fn().mockResolvedValue([located]) }),
      });

      fireEvent.click(screen.getByRole('button', { name: 'Scan with camera' }));

      const polygon = await vi.waitFor(() => {
        const node = container.querySelector('.camera-preview-boxes polygon');
        expect(node).not.toBeNull();
        return node;
      });
      expect(polygon).toHaveAttribute('points', '10,20 80,20 80,50 10,50');
      expect(container.querySelector('.camera-preview-boxes')).toHaveAttribute('viewBox', '0 0 200 100');
    });

    it('stops every camera track when the page is hidden and opens a new stream when visible', async () => {
      const stops = [vi.fn(), vi.fn()];
      getUserMedia.mockResolvedValue({
        getTracks: () => stops.map((stopTrack) => ({ stop: stopTrack })),
      });
      renderScanner({ onScan: vi.fn(), createDecoder: async () => decoderReturning([]) });

      fireEvent.click(screen.getByRole('button', { name: 'Scan with camera' }));
      expect(await screen.findByLabelText('Camera preview')).toBeInTheDocument();
      expect(getUserMedia).toHaveBeenCalledTimes(1);

      act(() => {
        setPageVisibility('hidden');
        document.dispatchEvent(new Event('visibilitychange'));
      });

      expect(stops[0]).toHaveBeenCalled();
      expect(stops[1]).toHaveBeenCalled();

      act(() => {
        setPageVisibility('visible');
        document.dispatchEvent(new Event('visibilitychange'));
      });

      await vi.waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(2));
    });

    it('stops the camera tracks on pagehide and restarts them when the page is visible again', async () => {
      renderScanner({ onScan: vi.fn(), createDecoder: async () => decoderReturning([]) });

      fireEvent.click(screen.getByRole('button', { name: 'Scan with camera' }));
      expect(await screen.findByLabelText('Camera preview')).toBeInTheDocument();

      act(() => {
        window.dispatchEvent(new Event('pagehide'));
      });

      expect(stop).toHaveBeenCalled();

      act(() => {
        setPageVisibility('visible');
        document.dispatchEvent(new Event('visibilitychange'));
      });

      await vi.waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(2));
    });

    it('does not open the camera when a stopped scan is hidden and shown', async () => {
      renderScanner({ onScan: vi.fn(), createDecoder: async () => decoderReturning([]) });

      fireEvent.click(screen.getByRole('button', { name: 'Scan with camera' }));
      expect(await screen.findByLabelText('Camera preview')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Stop camera' }));
      const opens = getUserMedia.mock.calls.length;

      act(() => {
        setPageVisibility('hidden');
        document.dispatchEvent(new Event('visibilitychange'));
        window.dispatchEvent(new Event('pagehide'));
        setPageVisibility('visible');
        document.dispatchEvent(new Event('visibilitychange'));
      });
      await settleCameraRestart();

      expect(getUserMedia).toHaveBeenCalledTimes(opens);
      expect(screen.getByRole('button', { name: 'Scan with camera' })).toBeInTheDocument();
    });

    it('does not restart the camera if the user stops scanning while the page is hidden', async () => {
      renderScanner({ onScan: vi.fn(), createDecoder: async () => decoderReturning([]) });

      fireEvent.click(screen.getByRole('button', { name: 'Scan with camera' }));
      expect(await screen.findByLabelText('Camera preview')).toBeInTheDocument();

      act(() => {
        setPageVisibility('hidden');
        document.dispatchEvent(new Event('visibilitychange'));
      });
      expect(stop).toHaveBeenCalled();
      const opens = getUserMedia.mock.calls.length;

      fireEvent.click(screen.getByRole('button', { name: 'Stop camera' }));
      act(() => {
        setPageVisibility('visible');
        document.dispatchEvent(new Event('visibilitychange'));
      });
      await settleCameraRestart();

      expect(getUserMedia).toHaveBeenCalledTimes(opens);
      expect(screen.getByRole('button', { name: 'Scan with camera' })).toBeInTheDocument();
    });

    it('does not reopen the camera after unmount when the page is shown again', async () => {
      const { unmount } = renderScanner({
        onScan: vi.fn(),
        createDecoder: async () => decoderReturning([]),
      });

      fireEvent.click(screen.getByRole('button', { name: 'Scan with camera' }));
      expect(await screen.findByLabelText('Camera preview')).toBeInTheDocument();
      unmount();
      const opens = getUserMedia.mock.calls.length;

      act(() => {
        setPageVisibility('hidden');
        document.dispatchEvent(new Event('visibilitychange'));
        window.dispatchEvent(new Event('pagehide'));
        setPageVisibility('visible');
        document.dispatchEvent(new Event('visibilitychange'));
      });
      await settleCameraRestart();

      expect(getUserMedia).toHaveBeenCalledTimes(opens);
    });

    it('sizes the picture from a wrapper so a phone can still see the queue', async () => {
      const { container } = renderScanner({ onScan: vi.fn(), createDecoder: async () => decoderReturning([]) });

      fireEvent.click(screen.getByRole('button', { name: 'Scan with camera' }));

      const video = await screen.findByLabelText('Camera preview');
      expect(video).toHaveClass('camera-preview-video');
      expect(container.querySelector('.camera-preview')).toContainElement(video);
      expect(await screen.findByText(/scans automatically/i)).toBeInTheDocument();
    });
  });
});
