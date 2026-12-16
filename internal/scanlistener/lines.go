package scanlistener

import (
	"io"
)

// OpenLines opens the evdev scanner at path and returns a reader that yields
// one barcode per line. The hub reads this where the server's listener would
// read the same device. Reading ends with an error when the scanner is
// unplugged, so a supervisor restarts the caller and reopens it.
func OpenLines(path string) (io.ReadCloser, error) {
	dev, _, err := openEvdev(path)
	if err != nil {
		return nil, err
	}
	return linesFrom(dev), nil
}

func linesFrom(dev io.ReadCloser) io.ReadCloser {
	pr, pw := io.Pipe()
	go func() {
		assembler := &lineAssembler{}
		for {
			k, err := readKeyEvent(dev)
			if err != nil {
				_ = pw.CloseWithError(err)
				return
			}
			line, ok := assembler.feed(k)
			if !ok {
				continue
			}
			assembler.reset()
			if line == "" {
				continue
			}
			if _, err := io.WriteString(pw, line+"\n"); err != nil {
				_ = dev.Close()
				return
			}
		}
	}()
	return &lineReader{PipeReader: pr, dev: dev}
}

type lineReader struct {
	*io.PipeReader
	dev io.ReadCloser
}

func (r *lineReader) Close() error {
	_ = r.dev.Close()
	return r.PipeReader.Close()
}
