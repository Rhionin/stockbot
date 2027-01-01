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

  # No remote state: a wrong variable on an import-every-run config would
  # otherwise delete the live record. Replacing it is refused too.
  lifecycle {
    prevent_destroy = true
  }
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

  lifecycle {
    prevent_destroy = true
  }
}

# Fly checks this TXT record to confirm the app owns the hostname before it
# serves the certificate for a proxied CNAME.
resource "cloudflare_dns_record" "fly_ownership" {
  count = var.fly_ownership_value == "" ? 0 : 1

  zone_id = var.zone_id
  name    = "_fly-ownership.${local.stockbot_name}"
  type    = "TXT"
  content = var.fly_ownership_value
  proxied = false
  ttl     = 1

  lifecycle {
    prevent_destroy = true
  }
}
