data "cloudflare_zone" "this" {
  filter = {
    name = var.zone_name
  }
}

module "dns" {
  source = "./modules/dns"

  zone_id               = data.cloudflare_zone.this.id
  zone_name             = var.zone_name
  target                = var.target
  tunnel_id             = var.tunnel_id
  fly_hostname          = var.fly_hostname
  acme_challenge_target = var.acme_challenge_target
}

# The record already exists and there is no state backend, so every run
# imports it before planning.
import {
  to = module.dns.cloudflare_dns_record.stockbot
  id = "${data.cloudflare_zone.this.id}/${var.stockbot_record_id}"
}
