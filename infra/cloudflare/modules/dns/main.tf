locals {
  stockbot_name = "stockbot.${var.zone_name}"
  stockbot_content = {
    tunnel = "${var.tunnel_id}.cfargotunnel.com"
    fly    = var.fly_hostname
  }
}

resource "cloudflare_dns_record" "stockbot" {
  zone_id = var.zone_id
  name    = local.stockbot_name
  type    = "CNAME"
  content = local.stockbot_content[var.target]
  proxied = true
  ttl     = 1
}

# With the proxy on, Fly cannot validate over HTTP and needs this record to
# issue the certificate.
resource "cloudflare_dns_record" "acme_challenge" {
  count = var.acme_challenge_target == "" ? 0 : 1

  zone_id = var.zone_id
  name    = "_acme-challenge.${local.stockbot_name}"
  type    = "CNAME"
  content = var.acme_challenge_target
  proxied = false
  ttl     = 1
}
