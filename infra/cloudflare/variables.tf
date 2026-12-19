variable "zone_name" {
  description = "Cloudflare zone that holds the records."
  type        = string
  default     = "rhionin.com"
}

variable "target" {
  description = "Where stockbot.rhionin.com points: \"tunnel\" (the Pi) or \"fly\" (Fly.io)."
  type        = string
}

variable "tunnel_id" {
  description = "Cloudflare Tunnel id; the record points at <tunnel_id>.cfargotunnel.com. Not a secret."
  type        = string
}

variable "fly_hostname" {
  description = "Fly.io hostname the record points at when target is \"fly\"."
  type        = string
  default     = "stockbot-inventory.fly.dev"
}

variable "stockbot_record_id" {
  description = "Id of the existing stockbot.rhionin.com record, imported on every run. Not a secret."
  type        = string
}

variable "acme_challenge_target" {
  description = "Value `fly certs add` prints for the _acme-challenge CNAME. Empty creates no record."
  type        = string
  default     = ""
}

variable "acme_challenge_record_id" {
  description = "Id of the existing _acme-challenge record. Set it once the record exists so each run imports it instead of creating it again."
  type        = string
  default     = ""
}
