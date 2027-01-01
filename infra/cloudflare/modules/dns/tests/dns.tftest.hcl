mock_provider "cloudflare" {}

variables {
  zone_id               = "zone123"
  zone_name             = "rhionin.com"
  tunnel_id             = "abc-tunnel"
  fly_hostname          = "abc123.stockbot.fly.dev"
  acme_challenge_target = ""
}

# Every run plans only. Each record has prevent_destroy, and the test teardown
# destroys whatever an apply run created, so an apply run would fail there.

run "fly_points_at_fly_and_is_proxied" {
  command = plan

  variables {
    target = "fly"
  }

  assert {
    condition     = cloudflare_dns_record.stockbot.content == "abc123.stockbot.fly.dev"
    error_message = "fly target must point at the configured fly_hostname"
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

run "fly_without_a_hostname_is_rejected" {
  command = plan

  variables {
    target       = "fly"
    fly_hostname = ""
  }

  expect_failures = [var.fly_hostname]
}

run "tunnel_needs_no_fly_hostname" {
  command = plan

  variables {
    target       = "tunnel"
    fly_hostname = ""
  }

  assert {
    condition     = cloudflare_dns_record.stockbot.content == "abc-tunnel.cfargotunnel.com"
    error_message = "tunnel target must plan without a fly hostname"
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

  assert {
    condition     = cloudflare_dns_record.acme_challenge[0].proxied == false
    error_message = "the challenge record must be unproxied so Fly can validate it"
  }
}

run "fly_with_challenge" {
  command = plan

  variables {
    target                = "fly"
    acme_challenge_target = "chal.flydns.net"
    fly_ownership_value   = "app-abc123"
  }

  assert {
    condition     = length(output.acme_challenge_records) == 1 && output.acme_challenge_records[0].proxied == false
    error_message = "the challenge record must be unproxied so Fly can validate it"
  }

  assert {
    condition     = output.acme_challenge_records == [{ name = "_acme-challenge.stockbot.rhionin.com", type = "CNAME", content = "chal.flydns.net", ttl = 1, proxied = false }]
    error_message = "the challenge record differs from the one rollback expects to keep"
  }

  assert {
    condition     = output.fly_ownership_records == [{ name = "_fly-ownership.stockbot.rhionin.com", type = "TXT", content = "app-abc123", ttl = 1, proxied = false }]
    error_message = "the ownership record differs from the one rollback expects to keep"
  }

  assert {
    condition     = output.stockbot_record == { name = "stockbot.rhionin.com", type = "CNAME", ttl = 1, proxied = true }
    error_message = "the stockbot record differs from the one rollback expects to keep"
  }
}

# A plan run's outputs can't be read by a later run, so both this run and the
# one above compare against the same expected records: equal to both means
# rollback leaves them unchanged.
run "rollback_to_tunnel_leaves_other_records_unchanged" {
  command = plan

  variables {
    target                = "tunnel"
    acme_challenge_target = "chal.flydns.net"
    fly_ownership_value   = "app-abc123"
  }

  assert {
    condition     = output.acme_challenge_records == [{ name = "_acme-challenge.stockbot.rhionin.com", type = "CNAME", content = "chal.flydns.net", ttl = 1, proxied = false }]
    error_message = "rollback must not change the challenge record"
  }

  assert {
    condition     = output.fly_ownership_records == [{ name = "_fly-ownership.stockbot.rhionin.com", type = "TXT", content = "app-abc123", ttl = 1, proxied = false }]
    error_message = "rollback must not change the ownership record"
  }

  assert {
    condition     = output.stockbot_record == { name = "stockbot.rhionin.com", type = "CNAME", ttl = 1, proxied = true }
    error_message = "rollback may only change the stockbot record's content"
  }
}

run "challenge_record_id_without_target_is_rejected" {
  command = plan

  variables {
    target                   = "fly"
    acme_challenge_target    = ""
    acme_challenge_record_id = "rec123"
  }

  expect_failures = [var.acme_challenge_record_id]
}

run "challenge_record_id_with_target_is_accepted" {
  command = plan

  variables {
    target                   = "fly"
    acme_challenge_target    = "chal.flydns.net"
    acme_challenge_record_id = "rec123"
  }

  assert {
    condition     = length(output.acme_challenge_records) == 1
    error_message = "the challenge record must exist for its id to be imported"
  }
}

run "empty_ownership_value_creates_no_ownership_record" {
  command = plan

  variables {
    target = "fly"
  }

  assert {
    condition     = length(cloudflare_dns_record.fly_ownership) == 0
    error_message = "no ownership record without a value"
  }
}

run "ownership_value_creates_an_unproxied_txt_record" {
  command = plan

  variables {
    target              = "fly"
    fly_ownership_value = "app-abc123"
  }

  assert {
    condition     = length(cloudflare_dns_record.fly_ownership) == 1
    error_message = "ownership record expected"
  }

  assert {
    condition     = cloudflare_dns_record.fly_ownership[0].name == "_fly-ownership.stockbot.rhionin.com"
    error_message = "ownership record name is wrong"
  }

  assert {
    condition     = cloudflare_dns_record.fly_ownership[0].type == "TXT" && cloudflare_dns_record.fly_ownership[0].content == "app-abc123"
    error_message = "ownership record must be a TXT record with the configured content"
  }

  assert {
    condition     = cloudflare_dns_record.fly_ownership[0].proxied == false
    error_message = "a TXT record cannot be proxied"
  }
}

run "ownership_record_id_without_value_is_rejected" {
  command = plan

  variables {
    target                  = "fly"
    fly_ownership_record_id = "rec456"
  }

  expect_failures = [var.fly_ownership_record_id]
}

run "ownership_record_id_with_value_is_accepted" {
  command = plan

  variables {
    target                  = "fly"
    fly_ownership_value     = "app-abc123"
    fly_ownership_record_id = "rec456"
  }

  assert {
    condition     = length(output.fly_ownership_records) == 1
    error_message = "the ownership record must exist for its id to be imported"
  }
}

# The mocked provider cannot show a refused destroy (the teardown would fail on
# it too), so this reads the module: every DNS record it manages must carry
# prevent_destroy, or a wrong variable on an import-every-run apply deletes a
# live record.
run "every_record_refuses_to_be_destroyed" {
  command = plan

  variables {
    target = "fly"
  }

  assert {
    condition = (
      length(regexall("resource \"cloudflare_dns_record\"", file("${path.module}/main.tf"))) == 3 &&
      length(regexall("prevent_destroy\\s*=\\s*true", file("${path.module}/main.tf"))) == 3
    )
    error_message = "each of the three DNS records (stockbot, _acme-challenge, _fly-ownership) must set lifecycle { prevent_destroy = true }"
  }
}
