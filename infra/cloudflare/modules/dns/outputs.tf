output "stockbot_record" {
  description = "The stockbot hostname record, minus the target-dependent content."
  value = {
    name    = cloudflare_dns_record.stockbot.name
    type    = cloudflare_dns_record.stockbot.type
    ttl     = cloudflare_dns_record.stockbot.ttl
    proxied = cloudflare_dns_record.stockbot.proxied
  }
}

output "fly_ownership_records" {
  description = "The Fly ownership TXT records, empty when no ownership value is set."
  value = [for r in cloudflare_dns_record.fly_ownership : {
    name    = r.name
    type    = r.type
    content = r.content
    ttl     = r.ttl
    proxied = r.proxied
  }]
}

output "acme_challenge_records" {
  description = "The ACME challenge records, empty when no challenge value is set."
  value = [for r in cloudflare_dns_record.acme_challenge : {
    name    = r.name
    type    = r.type
    content = r.content
    ttl     = r.ttl
    proxied = r.proxied
  }]
}
