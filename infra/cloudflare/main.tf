data "cloudflare_zone" "this" {
  filter = {
    name = var.zone_name
  }

  lifecycle {
    postcondition {
      condition     = self.zone_id != null && self.zone_id != ""
      error_message = "Cloudflare returned no id for the ${var.zone_name} zone. Check that the DNS token can read that zone."
    }
  }
}

# Provider v5 leaves the data source's id null when the zone is found by
# filter; only zone_id is filled.
locals {
  zone_id = data.cloudflare_zone.this.zone_id
}

module "dns" {
  source = "./modules/dns"

  zone_id                  = local.zone_id
  zone_name                = var.zone_name
  target                   = var.target
  tunnel_id                = var.tunnel_id
  fly_hostname             = var.fly_hostname
  acme_challenge_target    = var.acme_challenge_target
  acme_challenge_record_id = var.acme_challenge_record_id
  fly_ownership_value      = var.fly_ownership_value
  fly_ownership_record_id  = var.fly_ownership_record_id
}

# The record already exists and there is no state backend, so every run
# imports it before planning.
import {
  to = module.dns.cloudflare_dns_record.stockbot
  id = "${local.zone_id}/${var.stockbot_record_id}"
}

# Without this, the second run plans to create the challenge record again and
# Cloudflare rejects the duplicate.
import {
  for_each = var.acme_challenge_record_id == "" ? toset([]) : toset([var.acme_challenge_record_id])
  to       = module.dns.cloudflare_dns_record.acme_challenge[0]
  id       = "${local.zone_id}/${each.value}"
}

import {
  for_each = var.fly_ownership_record_id == "" ? toset([]) : toset([var.fly_ownership_record_id])
  to       = module.dns.cloudflare_dns_record.fly_ownership[0]
  id       = "${local.zone_id}/${each.value}"
}
