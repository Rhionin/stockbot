package sentryproxy

import (
	"testing"
)

func TestSentrySettingsTraceRates(t *testing.T) {
	env := func(m map[string]string) func(string) string { return func(k string) string { return m[k] } }
	prod := LoadSettings(env(map[string]string{"SENTRY_DSN": fakeSentryDSN}))
	if prod.TracesSampleRate != 1 || prod.BrowserTracesSampleRate != 1 {
		t.Fatalf("production rates = %v %v", prod.TracesSampleRate, prod.BrowserTracesSampleRate)
	}
	dev := LoadSettings(env(map[string]string{"SENTRY_DSN": fakeSentryDSN, "SENTRY_ENVIRONMENT": "development"}))
	if dev.TracesSampleRate != 1 || dev.BrowserTracesSampleRate != 1 {
		t.Fatalf("development rates = %v %v", dev.TracesSampleRate, dev.BrowserTracesSampleRate)
	}
	custom := LoadSettings(env(map[string]string{"SENTRY_DSN": fakeSentryDSN, "SENTRY_TRACES_SAMPLE_RATE": "0.5", "SENTRY_BROWSER_TRACES_SAMPLE_RATE": "0"}))
	if custom.TracesSampleRate != 0.5 || custom.BrowserTracesSampleRate != 0 {
		t.Fatalf("custom rates = %v %v", custom.TracesSampleRate, custom.BrowserTracesSampleRate)
	}
	bad := LoadSettings(env(map[string]string{"SENTRY_DSN": fakeSentryDSN, "SENTRY_TRACES_SAMPLE_RATE": "7"}))
	if bad.TracesSampleRate != 1 {
		t.Fatalf("out-of-range rate = %v", bad.TracesSampleRate)
	}
}
