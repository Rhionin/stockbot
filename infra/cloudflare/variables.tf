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
  description = "Fly.io hostname the record points at when target is \"fly\", exactly as the live record has it (the app-specific name `fly certs add` gives, such as <id>.stockbot-inventory.fly.dev). Required for target \"fly\". Not a secret."
  type        = string
  default     = ""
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

variable "fly_ownership_value" {
  description = "Content of the _fly-ownership.stockbot TXT record that `fly certs add` asks for, exactly as Cloudflare stores it. Empty creates no record."
  type        = string
  default     = ""
}

variable "fly_ownership_record_id" {
  description = "Id of the existing _fly-ownership record. Set it once the record exists so each run imports it instead of creating it again."
  type        = string
  default     = ""
}
