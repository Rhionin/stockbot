//go:build linux

package scanlistener

import (
	"bufio"
	"bytes"
	"encoding/binary"
	"io"
	"testing"
)

func evdevRecord(code uint16, value int32) []byte {
	buf := make([]byte, eventSize)
	binary.LittleEndian.PutUint16(buf[16:], evKey)
	binary.LittleEndian.PutUint16(buf[18:], code)
	binary.LittleEndian.PutUint32(buf[20:], uint32(value))
	return buf
}

func TestLinesFromYieldsOneBarcodePerLine(t *testing.T) {
	var raw bytes.Buffer
	for _, code := range []uint16{0x02, 0x03, 0x1c, 0x04, 0x1c} { // 1 2 Enter 3 Enter
		raw.Write(evdevRecord(code, valuePress))
		raw.Write(evdevRecord(code, 0))
	}
	lines := linesFrom(io.NopCloser(&raw))
	defer lines.Close()
	sc := bufio.NewScanner(lines)
	var got []string
	for sc.Scan() {
		got = append(got, sc.Text())
	}
	if len(got) != 2 || got[0] != "12" || got[1] != "3" {
		t.Fatalf("lines = %v, want [12 3]", got)
	}
	if err := sc.Err(); err != nil && err != io.EOF {
		t.Fatalf("a scanner that ends cleanly should end the stream, got %v", err)
	}
}
