package mediahttp

import (
	"strings"

	"golang.org/x/net/http/httpguts"
)

// ForwardableHeaders keeps site headers in their original order and lets the
// next HTTP client negotiate compression, frame requests and select byte ranges.
func ForwardableHeaders(headers []string) []string {
	// Connection can name additional per-connection fields anywhere in the list.
	connectionFields := make(map[string]bool)
	for _, header := range headers {
		name, value, ok := strings.Cut(header, ":")
		if !ok || !strings.EqualFold(strings.Trim(name, " \t"), "Connection") || !httpguts.ValidHeaderFieldValue(value) {
			continue
		}
		for field := range strings.SplitSeq(value, ",") {
			connectionFields[strings.ToLower(strings.TrimSpace(field))] = true
		}
	}

	forwarded := make([]string, 0, len(headers))
	for _, header := range headers {
		name, value, ok := strings.Cut(header, ":")
		name = strings.Trim(name, " \t")
		if !ok || !httpguts.ValidHeaderFieldName(name) || !httpguts.ValidHeaderFieldValue(value) {
			continue
		}
		field := strings.ToLower(name)
		switch field {
		case "accept-encoding", "host", "content-length", "range", "if-range",
			"connection", "keep-alive", "proxy-authenticate", "proxy-authorization",
			"proxy-connection", "te", "trailer", "transfer-encoding", "upgrade":
			continue
		}
		if !connectionFields[field] {
			forwarded = append(forwarded, name+":"+value)
		}
	}
	return forwarded
}
