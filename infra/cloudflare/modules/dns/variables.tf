variable "zone_id" {
  description = "Id of the zone that holds the records."
  type        = string
}

variable "zone_name" {
  description = "Name of the zone that holds the records."
  type        = string
}

variable "target" {
  description = "Where stockbot.<zone> points: \"tunnel\" (the Pi) or \"fly\" (Fly.io)."
  type        = string

  validation {
    condition     = contains(["tunnel", "fly"], var.target)
    error_message = "target must be \"tunnel\" or \"fly\"."
  }
}

variable "tunnel_id" {
  description = "Cloudflare Tunnel id; the record points at <tunnel_id>.cfargotunnel.com."
  type        = string
}

variable "fly_hostname" {
  description = "Fly.io hostname the record points at when target is \"fly\", exactly as the live record has it. Empty is allowed only for target \"tunnel\"."
  type        = string
  default     = ""

  validation {
    condition     = var.target != "fly" || var.fly_hostname != ""
    error_message = "target \"fly\" needs fly_hostname, the value the live stockbot record points at, so an apply does not repoint it."
  }
}

variable "acme_challenge_target" {
  description = "Value `fly certs add` prints for the _acme-challenge CNAME. Empty creates no record."
  type        = string
}

variable "acme_challenge_record_id" {
  description = "Id of the existing _acme-challenge record, imported by the root config. Empty when it does not exist yet."
  type        = string
  default     = ""

  validation {
    condition     = var.acme_challenge_record_id == "" || var.acme_challenge_target != ""
    error_message = "acme_challenge_record_id needs acme_challenge_target, because there is no challenge record to import it into."
  }
}

variable "fly_ownership_value" {
  description = "Content of the _fly-ownership TXT record, exactly as Cloudflare stores it. Empty creates no record."
  type        = string
  default     = ""
}

variable "fly_ownership_record_id" {
  description = "Id of the existing _fly-ownership record, imported by the root config. Empty when it does not exist yet."
  type        = string
  default     = ""

  validation {
    condition     = var.fly_ownership_record_id == "" || var.fly_ownership_value != ""
    error_message = "fly_ownership_record_id needs fly_ownership_value, because there is no ownership record to import it into."
  }
}
