use stockbot_scanner_core::reader_supply::{
    reader_start_radio_busy, ReaderSupply, INITIAL_JOIN_WAIT_MS, LINGER_MS, WARMUP_MS,
};

#[test]
fn reader_start_waits_for_initial_join_but_still_works_offline() {
    let mut supply = ReaderSupply::default();
    supply.applied(0, false);
    assert_eq!(
        supply.pending(100, true, reader_start_radio_busy(100, true, false)),
        None
    );
    assert_eq!(
        supply.pending(200, true, reader_start_radio_busy(200, false, false)),
        Some(true)
    );
    assert_eq!(
        supply.pending(
            INITIAL_JOIN_WAIT_MS,
            true,
            reader_start_radio_busy(INITIAL_JOIN_WAIT_MS, true, false)
        ),
        Some(true)
    );
    assert_eq!(
        supply.pending(
            INITIAL_JOIN_WAIT_MS,
            true,
            reader_start_radio_busy(INITIAL_JOIN_WAIT_MS, false, true)
        ),
        None
    );
}

fn on(supply: &mut ReaderSupply, now: u64) {
    assert_eq!(supply.pending(now, true, false), Some(true));
    supply.applied(now, true);
}

#[test]
fn the_first_call_sets_the_output_even_when_nothing_is_wanted() {
    let mut supply = ReaderSupply::default();
    assert_eq!(supply.pending(0, false, false), Some(false));
    supply.applied(0, false);
    assert_eq!(supply.pending(10, false, false), None);
    assert!(!supply.is_on());
}

#[test]
fn it_switches_on_when_decoding_is_wanted_and_asks_once() {
    let mut supply = ReaderSupply::default();
    supply.applied(0, false);
    on(&mut supply, 100);
    assert_eq!(supply.pending(150, true, false), None);
    assert!(supply.is_on());
}

#[test]
fn a_failed_write_is_asked_for_again() {
    let mut supply = ReaderSupply::default();
    supply.applied(0, false);
    assert_eq!(supply.pending(100, true, false), Some(true));
    assert_eq!(supply.pending(200, true, false), Some(true));
}

#[test]
fn it_stays_on_for_the_linger_then_switches_off() {
    let mut supply = ReaderSupply::default();
    supply.applied(0, false);
    on(&mut supply, 100);
    assert_eq!(supply.pending(5_000, false, false), None);
    assert_eq!(supply.pending(5_000 + LINGER_MS - 1, false, false), None);
    assert_eq!(supply.pending(5_000 + LINGER_MS, false, false), Some(false));
    supply.applied(5_000 + LINGER_MS, false);
    assert!(!supply.is_on());
}

#[test]
fn wanting_decoding_again_during_the_linger_cancels_it() {
    let mut supply = ReaderSupply::default();
    supply.applied(0, false);
    on(&mut supply, 100);
    assert_eq!(supply.pending(5_000, false, false), None);
    assert_eq!(supply.pending(5_500, true, false), None);
    // The linger starts over when decoding stops again.
    assert_eq!(supply.pending(5_600, false, false), None);
    assert_eq!(supply.pending(5_600 + LINGER_MS - 1, false, false), None);
}

#[test]
fn the_reader_is_warming_up_only_just_after_power_on() {
    let mut supply = ReaderSupply::default();
    supply.applied(0, false);
    assert!(!supply.warming_up(100));
    on(&mut supply, 1_000);
    assert!(supply.warming_up(1_000 + WARMUP_MS - 1));
    assert!(!supply.warming_up(1_000 + WARMUP_MS));
}

#[test]
fn switching_on_waits_for_a_request_in_flight_but_switching_off_does_not() {
    let mut supply = ReaderSupply::default();
    supply.applied(0, false);
    assert_eq!(supply.pending(100, true, true), None);
    assert_eq!(supply.pending(200, true, false), Some(true));
    supply.applied(200, true);
    assert_eq!(supply.pending(300, false, true), None);
    assert_eq!(supply.pending(300 + LINGER_MS, false, true), Some(false));
}

#[test]
fn unknown_supply_must_be_verified_off_before_start_or_reconnect() {
    let mut supply = ReaderSupply::default();
    for t in 0..3 {
        assert_eq!(supply.pending(t, true, false), Some(false));
    }
    supply.applied(3, false);
    assert_eq!(supply.pending(4, true, true), None);
    on(&mut supply, 5);
    assert_eq!(supply.pending(6, true, true), None);
    assert!(supply.is_on());
}

#[test]
fn a_reader_powered_with_the_board_gets_the_same_start_up_grace() {
    use stockbot_scanner_core::reader_supply::{starting_with_board, WARMUP_MS};
    assert!(starting_with_board(0));
    assert!(starting_with_board(WARMUP_MS - 1));
    assert!(!starting_with_board(WARMUP_MS));
}
