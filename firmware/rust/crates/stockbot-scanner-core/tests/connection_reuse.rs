use stockbot_scanner_core::connection_reuse::send_reusing;

/// Runs one request. Connections are numbered as they open; `dead` ones fail to send.
fn request(slot: &mut Option<u32>, opened: &mut u32, keep: bool, dead: &[u32]) -> Result<u32, ()> {
    send_reusing(
        slot,
        keep,
        || {
            *opened += 1;
            Ok(*opened)
        },
        |connection| {
            if dead.contains(connection) {
                Err(())
            } else {
                Ok(*connection)
            }
        },
    )
}

#[test]
fn a_second_request_reuses_the_connection() {
    let (mut slot, mut opened) = (None, 0);
    assert_eq!(request(&mut slot, &mut opened, true, &[]), Ok(1));
    assert_eq!(request(&mut slot, &mut opened, true, &[]), Ok(1));
    assert_eq!(opened, 1);
}

#[test]
fn a_stale_connection_is_replaced_and_the_request_sent_again() {
    let (mut slot, mut opened) = (Some(7), 7);
    assert_eq!(request(&mut slot, &mut opened, true, &[7]), Ok(8));
    assert_eq!(slot, Some(8));
}

#[test]
fn a_new_connection_that_fails_is_not_retried_or_kept() {
    let (mut slot, mut opened) = (None, 0);
    assert_eq!(request(&mut slot, &mut opened, true, &[1, 2]), Err(()));
    assert_eq!((slot, opened), (None, 1));
}

#[test]
fn a_one_off_request_neither_uses_nor_leaves_a_connection() {
    let (mut slot, mut opened) = (Some(7), 7);
    assert_eq!(request(&mut slot, &mut opened, false, &[]), Ok(8));
    assert_eq!(slot, None);
}
