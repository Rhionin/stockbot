use stockbot_scanner_core::power_trial::Trial;

#[test]
fn battery_boots_alternate_and_a_brownout_counts_against_the_boot_it_ended() {
    let mut trial = Trial::default();
    assert_eq!(trial.start_boot(false, true), Some(true));
    // The powered boot browned out; this one is unpowered and ends normally.
    assert_eq!(trial.start_boot(true, true), Some(false));
    assert_eq!(trial.start_boot(false, true), Some(true));
    assert_eq!(
        trial.to_json(),
        "{\"t\":\"readerTrial\",\"poweredBoots\":2,\"poweredBrownouts\":1,\"unpoweredBoots\":1,\"unpoweredBrownouts\":0}"
    );
}

#[test]
fn external_power_tries_nothing_but_still_judges_the_last_battery_boot() {
    let mut trial = Trial::default();
    trial.start_boot(false, true);
    let mut restored = Trial::decode(&trial.encode());
    assert_eq!(restored.start_boot(true, false), None);
    assert_eq!(restored.start_boot(true, false), None);
    assert!(restored.to_json().contains("\"poweredBrownouts\":1"));
}

#[test]
fn unreadable_storage_starts_over() {
    assert_eq!(Trial::decode("nonsense"), Trial::default());
}
