//! Keeping one server connection open between requests.

/// Sends over the connection in `slot`, opening one if there is none. A reused connection may have
/// gone stale unnoticed, so its failure earns one more try on a new one; a new connection's failure
/// is final. With `keep` false the request gets its own connection, which is not kept.
///
/// Only send requests that are safe to repeat through a kept connection.
pub fn send_reusing<C, T, E>(
    slot: &mut Option<C>,
    keep: bool,
    mut connect: impl FnMut() -> Result<C, E>,
    mut send: impl FnMut(&mut C) -> Result<T, E>,
) -> Result<T, E> {
    if !keep {
        *slot = None;
    } else if let Some(mut connection) = slot.take() {
        if let Ok(response) = send(&mut connection) {
            *slot = Some(connection);
            return Ok(response);
        }
    }
    let mut connection = connect()?;
    let response = send(&mut connection)?;
    if keep {
        *slot = Some(connection);
    }
    Ok(response)
}
