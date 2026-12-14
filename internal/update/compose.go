package update

import (
	"bufio"
	"io"
	"regexp"
	"strings"
)

// ServiceImage is one service and the image `docker compose config` resolved
// for it.
type ServiceImage struct {
	Service string
	Image   string
}

var (
	composeServiceLine = regexp.MustCompile(`^  [^ ].*:[[:space:]]*$`)
	composeImageLine   = regexp.MustCompile(`^    image:[[:space:]]+`)
)

// ComposeServiceImages reads the YAML `docker compose config` prints and
// returns each service that names an image, in file order. It reads only the
// fixed layout compose emits (two-space service keys, four-space image keys),
// so the host needs no YAML parser. Services without an image are skipped.
func ComposeServiceImages(r io.Reader) ([]ServiceImage, error) {
	var out []ServiceImage
	inServices := false
	service := ""
	br := bufio.NewReader(r)
	for {
		line, err := br.ReadString('\n')
		if line != "" {
			line = strings.TrimSuffix(line, "\n")
			switch {
			case strings.HasPrefix(line, "services:"):
				inServices = true
			case !inServices:
			case line != "" && line[0] != ' ' && line[0] != '#':
				inServices = false
			case composeServiceLine.MatchString(line):
				service = strings.TrimSuffix(strings.Fields(line)[0], ":")
			case composeImageLine.MatchString(line):
				image := unquote(composeImageLine.ReplaceAllString(line, ""))
				if service != "" {
					out = append(out, ServiceImage{Service: service, Image: image})
				}
			}
		}
		if err == io.EOF {
			return out, nil
		}
		if err != nil {
			return nil, err
		}
	}
}

// unquote drops one pair of surrounding double quotes, then single quotes,
// the way compose quotes image refs that look like other YAML types.
func unquote(s string) string {
	s = strings.TrimPrefix(s, `"`)
	s = strings.TrimSuffix(s, `"`)
	s = strings.TrimPrefix(s, `'`)
	return strings.TrimSuffix(s, `'`)
}
