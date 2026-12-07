package server

// withKrogerAppAfterSaveTestHook injects a failure after saveApp writes
// credentials, so tests can check that the save rolls back.
func withKrogerAppAfterSaveTestHook(fn func() error) Option {
	return func(c *config) {
		c.krogerAppAfterSaveTestHook = fn
	}
}
