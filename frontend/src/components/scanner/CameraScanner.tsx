// Opt-in camera capture for phones and for desktops that have a webcam.
// The camera stays off until the user asks for it, and the same onScan
// callback the hardware scanner uses receives each barcode.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Button, Form, Group, Loader, Stack, TextInput } from '@stockbot/ui/primitives';
import { webStyle } from '@stockbot/ui/theme';
import {
  CAMERA_START_TIMEOUT_MS,
  RESCAN_COOLDOWN_MS,
  SCAN_INTERVAL_MS,
  browserMediaDevices,
  vibrateIfSupported,
  cameraBlockReason,
  describeCameraError,
  openCameraStream,
  shouldAcceptScan,
  type CameraBlock,
  type FacingMode,
  type PriorScan,
} from './cameraAccess';
import { outlineAttribute } from './cameraOverlay';
import { createFrameDecoder, DEFAULT_BARCODE_FORMATS, type DecodedBarcode, type FrameDecoder } from './frameDecoder';
import { useCameraPaused } from './useCameraPaused';

const manualField = webStyle({ flex: '1 1 12rem' });

export interface CameraScannerProps {
  onScan: (barcode: string) => void;
  onOpenChange?: (open: boolean) => void;
  // Bumping this opens the camera, for a launcher rendered elsewhere on the page.
  openRequest?: number;
  hideLauncher?: boolean;
  formats?: readonly string[];
  // Test seam. Production uses the native detector, then ZXing.
  createDecoder?: (formats: readonly string[]) => Promise<FrameDecoder | null>;
}

const CAPTURE_FLASH_MS = 700;

function CameraIcon() {
  return (
    <svg className="scan-camera-icon" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
      <path
        fill="currentColor"
        d="M9.5 6.5 8.2 8H5.5A1.5 1.5 0 0 0 4 9.5v8A1.5 1.5 0 0 0 5.5 19h13a1.5 1.5 0 0 0 1.5-1.5v-8A1.5 1.5 0 0 0 18.5 8h-2.7l-1.3-1.5h-5Zm2.5 3.2a3.3 3.3 0 1 1 0 6.6 3.3 3.3 0 0 1 0-6.6Z"
      />
    </svg>
  );
}

export function CameraScanner({
  onScan,
  onOpenChange,
  openRequest = 0,
  hideLauncher = false,
  formats = DEFAULT_BARCODE_FORMATS,
  createDecoder = createFrameDecoder,
}: CameraScannerProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const onScanRef = useRef(onScan);
  const onOpenChangeRef = useRef(onOpenChange);
  const flashTimer = useRef(0);
  useEffect(() => {
    onScanRef.current = onScan;
  }, [onScan]);
  useEffect(() => {
    onOpenChangeRef.current = onOpenChange;
  }, [onOpenChange]);

  const [active, setActive] = useState(false);
  const [block, setBlock] = useState<CameraBlock | null>(null);
  const [facing, setFacing] = useState<FacingMode>('environment');
  const [previewReady, setPreviewReady] = useState(false);
  const [needsTap, setNeedsTap] = useState(false);
  const [canSwitch, setCanSwitch] = useState(false);
  const [lastScan, setLastScan] = useState('');
  const [flash, setFlash] = useState(false);
  const [outline, setOutline] = useState<DecodedBarcode | null>(null);
  const [manualBarcode, setManualBarcode] = useState('');
  const releaseCameraRef = useRef<() => void>(() => {});
  // Hide and page unload release the live stream immediately. The flag also
  // drops the capture effect so a visible page can open a fresh stream, and
  // so a scan the user already stopped stays stopped.
  const cameraPaused = useCameraPaused(active && block === null, () => {
    releaseCameraRef.current();
    setPreviewReady(false);
    setNeedsTap(false);
    setOutline(null);
  });

  const markCaptured = useCallback((value: string) => {
    setLastScan(value);
    setFlash(true);
    window.clearTimeout(flashTimer.current);
    flashTimer.current = window.setTimeout(() => setFlash(false), CAPTURE_FLASH_MS);
    try {
      vibrateIfSupported(40);
    } catch {
      // Vibration is a bonus cue; a missing or blocked API should not stop the scan.
    }
  }, []);

  useEffect(() => () => window.clearTimeout(flashTimer.current), []);

  useEffect(() => {
    onOpenChangeRef.current?.(active);
  }, [active]);

  useEffect(() => {
    if (!active || block !== null || cameraPaused) return;

    let cancelled = false;
    const isCancelled = (): boolean => cancelled;
    let stream: MediaStream | null = null;
    let opening: Promise<MediaStream> | null = null;
    let timer = 0;
    let last: PriorScan | null = null;

    const wait = (ms: number) => new Promise<void>((resolve) => {
      timer = window.setTimeout(resolve, ms);
    });

    const stopTracks = (media: MediaStream) => {
      media.getTracks().forEach((track) => track.stop());
    };

    // Stop whatever is already open, and any getUserMedia that resolves after
    // the page freezes. Does not by itself mark the session cancelled: a
    // failed preview still needs to explain why.
    const releaseStream = () => {
      window.clearTimeout(timer);
      if (stream) {
        stopTracks(stream);
        stream = null;
      }
      if (opening) {
        void opening.then(stopTracks).catch(() => undefined);
        opening = null;
      }
      if (videoRef.current) videoRef.current.srcObject = null;
    };
    const abortCapture = () => {
      cancelled = true;
      releaseStream();
    };
    releaseCameraRef.current = abortCapture;

    void (async () => {
      let decoder: FrameDecoder | null;
      try {
        decoder = await createDecoder(formats);
      } catch {
        decoder = null;
      }
      if (isCancelled()) return;
      if (decoder === null) {
        setBlock({
          kind: 'unsupported',
          message: 'Barcode scanning is not supported in this browser. Type the barcode instead.',
        });
        return;
      }

      const pending = openCameraStream(facing);
      opening = pending;
      let timedOut = false as boolean;
      let opened: MediaStream;
      try {
        opened = await Promise.race([
          pending,
          new Promise<MediaStream>((_resolve, reject) => {
            timer = window.setTimeout(() => {
              timedOut = true;
              reject(new DOMException('The camera did not respond.', 'AbortError'));
            }, CAMERA_START_TIMEOUT_MS);
          }),
        ]);
      } catch (error) {
        // getUserMedia can still resolve after we gave up. Stop that stream so
        // the camera indicator does not stay on.
        if (timedOut) {
          void pending.then(stopTracks).catch(() => undefined);
        }
        opening = null;
        if (!isCancelled()) setBlock({ kind: 'camera', message: describeCameraError(error) });
        return;
      }
      window.clearTimeout(timer);
      if (isCancelled()) {
        stopTracks(opened);
        return;
      }
      opening = null;
      stream = opened;

      const video = videoRef.current;
      if (video === null) {
        releaseStream();
        if (!isCancelled()) setBlock({ kind: 'camera', message: 'The camera preview could not start.' });
        return;
      }
      video.srcObject = stream;
      video.muted = true;
      // iOS drops the click gesture during the camera prompt, so play() can
      // reject until the person taps the picture. Keep the stream and ask.
      try {
        await video.play();
        if (!isCancelled()) setNeedsTap(false);
      } catch (error) {
        const name = error instanceof DOMException ? error.name : '';
        if (name === 'NotAllowedError' || name === 'AbortError') {
          if (!isCancelled()) setNeedsTap(true);
        } else {
          releaseStream();
          if (!isCancelled()) setBlock({ kind: 'camera', message: 'The camera preview could not start.' });
          return;
        }
      }
      if (isCancelled()) {
        releaseStream();
        return;
      }
      setPreviewReady(true);

      try {
        const devices = await browserMediaDevices()?.enumerateDevices?.();
        const cameras = devices?.filter((device) => device.kind === 'videoinput').length ?? 0;
        if (!isCancelled()) setCanSwitch(cameras > 1);
      } catch {
        if (!isCancelled()) setCanSwitch(false);
      }

      while (!isCancelled()) {
        // A hidden tab has nothing to decode. The tracks themselves are
        // released by useCameraPaused; this only avoids work in the gap
        // before that pause commits.
        if (!document.hidden) {
          try {
            const hits = await decoder.detect(video);
            // The page may have hidden while this frame was in flight. The
            // tracks are already stopped; don't treat that frame as a scan.
            if (isCancelled()) break;
            const hit = hits.find((entry) => entry.value !== '');
            const located = hit !== undefined && hit.frameWidth > 0 && hit.frameHeight > 0 && hit.corners.length >= 2
              ? hit
              : null;
            setOutline((current) => (located === null && current === null ? current : located));
            const now = Date.now();
            if (hit !== undefined && shouldAcceptScan(last, hit.value, now, RESCAN_COOLDOWN_MS)) {
              last = { value: hit.value, at: now };
              markCaptured(hit.value);
              onScanRef.current(hit.value);
            }
          } catch {
            // One undecodable frame is normal between successful reads.
          }
        }
        if (isCancelled()) break;
        await wait(SCAN_INTERVAL_MS);
      }
    })();

    return () => {
      abortCapture();
      if (releaseCameraRef.current === abortCapture) releaseCameraRef.current = () => {};
    };
  }, [active, block, cameraPaused, createDecoder, facing, formats, markCaptured]);

  const openRef = useRef(open);
  useEffect(() => {
    openRef.current = open;
  });
  const handledOpenRequest = useRef(0);
  useEffect(() => {
    if (openRequest === handledOpenRequest.current) return;
    handledOpenRequest.current = openRequest;
    openRef.current();
  }, [openRequest]);

  function open() {
    const blocked = cameraBlockReason();
    setLastScan('');
    setFlash(false);
    setOutline(null);
    setPreviewReady(false);
    setNeedsTap(false);
    setCanSwitch(false);
    setManualBarcode('');
    setBlock(blocked);
    setActive(true);
  }

  function close() {
    setActive(false);
    setBlock(null);
    setPreviewReady(false);
    setNeedsTap(false);
    setCanSwitch(false);
    setLastScan('');
    setFlash(false);
    setOutline(null);
    setManualBarcode('');
  }

  function retry() {
    setPreviewReady(false);
    setNeedsTap(false);
    setCanSwitch(false);
    setOutline(null);
    setBlock(null);
  }

  function switchCamera() {
    setPreviewReady(false);
    setNeedsTap(false);
    setOutline(null);
    setFacing((current) => (current === 'environment' ? 'user' : 'environment'));
  }

  async function resumePreview() {
    const video = videoRef.current;
    if (video === null) return;
    try {
      await video.play();
      setNeedsTap(false);
    } catch {
      setNeedsTap(true);
    }
  }

  function submitManualBarcode() {
    const trimmed = manualBarcode.trim();
    if (trimmed === '') return;
    onScan(trimmed);
    setManualBarcode('');
  }

  if (!active) {
    if (hideLauncher) return null;
    return (
      <div className="camera-scanner-region" role="region" aria-label="Camera barcode scanner">
        <Button
          size="compact-sm"
          variant="light"
          leftSection={<CameraIcon />}
          aria-label="Scan with camera"
          onPress={open}
        >
          Camera
        </Button>
      </div>
    );
  }

  if (block !== null) {
    return (
      <Stack gap="sm" webHook="camera-scanner-region camera-scanner-fallback" role="region" aria-label="Camera barcode scanner">
        <Alert color="yellow" title="Camera scanning unavailable">
          {block.message}
        </Alert>
        <Form onSubmit={submitManualBarcode}>
          <Group align="flex-end" wrap="wrap">
            <TextInput
              label="Type a barcode"
              placeholder="Enter barcode"
              value={manualBarcode}
              onChangeText={setManualBarcode}
              style={manualField}
            />
            <Button submit>Add scan</Button>
          </Group>
        </Form>
        <Group>
          {block.kind === 'camera' && (
            <Button variant="default" onPress={retry}>Try again</Button>
          )}
          <Button variant="default" onPress={close}>Close</Button>
        </Group>
      </Stack>
    );
  }

  const status = !previewReady
    ? 'Starting camera…'
    : lastScan !== ''
      ? `Captured ${lastScan}`
      : 'Hold a barcode in the frame. It scans automatically.';
  const outlinePoints = outline === null ? '' : outlineAttribute(outline.corners);

  return (
    <Stack gap="xs" webHook="camera-scanner-region" role="region" aria-label="Camera barcode scanner">
      <div className={flash ? 'camera-preview camera-preview--captured' : 'camera-preview'}>
        <video
          ref={videoRef}
          className="camera-preview-video"
          muted
          playsInline
          autoPlay
          aria-label="Camera preview"
          onPlay={() => setNeedsTap(false)}
        />
        {outline !== null && outlinePoints !== '' && (
          <svg
            className="camera-preview-boxes"
            viewBox={`0 0 ${outline.frameWidth} ${outline.frameHeight}`}
            preserveAspectRatio="xMidYMid slice"
            aria-hidden="true"
          >
            <polygon points={outlinePoints} />
          </svg>
        )}
        {outline === null && previewReady && !needsTap && (
          <div className="camera-preview-reticle" aria-hidden="true" />
        )}
        {flash && <div className="camera-preview-flash" aria-hidden="true" />}
        {!previewReady && (
          <div style={{ position: 'absolute', top: '50%', left: '50%', transform: 'translate(-50%, -50%)' }}>
            <Loader aria-label="Starting camera" />
          </div>
        )}
        {needsTap ? (
          <button type="button" className="camera-preview-tap" onClick={() => void resumePreview()}>
            Tap to start scanning
          </button>
        ) : (
          <p className={lastScan !== '' ? 'camera-preview-status camera-preview-status--captured' : 'camera-preview-status'} role="status" aria-live="polite">
            {status}
          </p>
        )}
      </div>
      <Group>
        <Button variant="default" onPress={close}>Stop camera</Button>
        {canSwitch && (
          <Button variant="default" onPress={switchCamera}>Switch camera</Button>
        )}
      </Group>
    </Stack>
  );
}
