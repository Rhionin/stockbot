// Package clientmsg holds the sentences a household sees when a request
// cannot be completed. A generic server error must not replace a classified
// failure. The real error stays in the server log.
package clientmsg

// Busy is the sentence for HTTP 503 when the pantry database stays locked
// past the busy timeout. It is the only busy sentence.
const Busy = "Stockbot is busy right now. Try again in a moment."

// NoSpace is the sentence for HTTP 503 when SQLite cannot write because
// the disk is full.
const NoSpace = "Stockbot is out of storage space, so this wasn't saved."

// PreviewNoSpace is the sentence when a preview copy cannot be written
// because the data volume is full. The client can retry.
const PreviewNoSpace = "There isn't enough space to preview that right now. Please try again."

// Generic is the sentence for every other 5xx. It is one constant so the
// wording can change without hunting through handlers.
const Generic = "Something went wrong. Try again."

// AuthNotConfigured is the sentence for HTTP 503 when sign-in is required
// and no household password is configured.
const AuthNotConfigured = "Sign-in isn't set up yet."

// ReadOnly is the sentence for HTTP 503 while the server is frozen for a move.
const ReadOnly = "Stockbot is moving to a new home. Changes are paused for a few minutes."
