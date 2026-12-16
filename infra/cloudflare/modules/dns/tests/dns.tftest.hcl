mock_provider "cloudflare" {}

variables {
  zone_id               = "zone123"
  zone_name             = "rhionin.com"
  tunnel_id             = "abc-tunnel"
  fly_hostname          = "stockbot.fly.dev"
  acme_challenge_target = ""
}

run "fly_points_at_fly_and_is_proxied" {
  command = plan

  variables {
    target = "fly"
  }

  assert {
    condition     = cloudflare_dns_record.stockbot.content == "stockbot.fly.dev"
    error_message = "fly target must point at stockbot.fly.dev"
  }

  assert {
    condition     = cloudflare_dns_record.stockbot.proxied == true
    error_message = "stockbot record must stay proxied"
  }
}

run "tunnel_points_at_the_tunnel" {
  command = plan

  variables {
    target = "tunnel"
  }

  assert {
    condition     = cloudflare_dns_record.stockbot.content == "abc-tunnel.cfargotunnel.com"
    error_message = "tunnel target must point at the tunnel CNAME"
  }

  assert {
    condition     = cloudflare_dns_record.stockbot.proxied == true
    error_message = "stockbot record must stay proxied"
  }
}

run "unknown_target_is_rejected" {
  command = plan

  variables {
    target = "heroku"
  }

  expect_failures = [var.target]
}

run "empty_acme_value_creates_no_challenge_record" {
  command = plan

  variables {
    target = "fly"
  }

  assert {
    condition     = length(cloudflare_dns_record.acme_challenge) == 0
    error_message = "no challenge record without a value"
  }
}

run "acme_value_creates_challenge_record" {
  command = plan

  variables {
    target                = "fly"
    acme_challenge_target = "stockbot.rhionin.com.abc.flydns.net"
  }

  assert {
    condition     = length(cloudflare_dns_record.acme_challenge) == 1
    error_message = "challenge record expected"
  }

  assert {
    condition     = cloudflare_dns_record.acme_challenge[0].name == "_acme-challenge.stockbot.rhionin.com"
    error_message = "challenge record name is wrong"
  }

  assert {
    condition     = cloudflare_dns_record.acme_challenge[0].content == "stockbot.rhionin.com.abc.flydns.net"
    error_message = "challenge record content is wrong"
  }
}

run "rollback_to_tunnel_leaves_other_records_unchanged" {
  command = plan

  variables {
    target                = "tunnel"
    acme_challenge_target = "chal.flydns.net"
  }

  assert {
    condition = (
      cloudflare_dns_record.acme_challenge[0].content == "chal.flydns.net"
      && cloudflare_dns_record.acme_challenge[0].proxied == false
      && cloudflare_dns_record.stockbot.name == "stockbot.rhionin.com"
      && cloudflare_dns_record.stockbot.type == "CNAME"
      && cloudflare_dns_record.stockbot.ttl == 1
    )
    error_message = "rollback must leave every other attribute and record unchanged"
  }
}
