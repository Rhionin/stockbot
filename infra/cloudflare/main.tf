data "cloudflare_zone" "this" {
  filter = {
    name = var.zone_name
  }
}

module "dns" {
  source = "./modules/dns"

  zone_id                  = data.cloudflare_zone.this.id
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
  id = "${data.cloudflare_zone.this.id}/${var.stockbot_record_id}"
}

# Without this, the second run plans to create the challenge record again and
# Cloudflare rejects the duplicate.
import {
  for_each = var.acme_challenge_record_id == "" ? toset([]) : toset([var.acme_challenge_record_id])
  to       = module.dns.cloudflare_dns_record.acme_challenge[0]
  id       = "${data.cloudflare_zone.this.id}/${each.value}"
}

import {
  for_each = var.fly_ownership_record_id == "" ? toset([]) : toset([var.fly_ownership_record_id])
  to       = module.dns.cloudflare_dns_record.fly_ownership[0]
  id       = "${data.cloudflare_zone.this.id}/${each.value}"
}
