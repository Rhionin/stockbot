import { useState } from 'react';
import { Alert, Anchor, Button, Form, PasswordInput, Stack, Text, TextInput, Title } from '@stockbot/ui/primitives';
import { useHouseholdSession } from '../auth/householdSession';
import { signUpUrl } from '../product/databaseSites';
import { clearOffAccount, getOffAccount, LOCAL_OFF_OWNER, setOffAccount } from '../product/offAccount';
import { OffError, verifyOffLogin } from '../product/offClient';

export function OffAccountSetting() {
  const { auth } = useHouseholdSession();
  const owner = auth?.user?.id ?? LOCAL_OFF_OWNER;
  const [linkedFor, setLinkedFor] = useState(() => ({ owner, account: getOffAccount(owner) }));
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');

  // The signed-in user can change without this page remounting.
  const account = linkedFor.owner === owner ? linkedFor.account : getOffAccount(owner);

  const link = async () => {
    setPending(true);
    setError('');
    const candidate = { userId: username.trim(), password };
    try {
      await verifyOffLogin(candidate);
      setOffAccount(owner, candidate);
      setLinkedFor({ owner, account: candidate });
      setUsername('');
      setPassword('');
    } catch (failure) {
      setError(failure instanceof OffError ? failure.message : "Couldn't reach Open Food Facts. Try again.");
    } finally {
      setPending(false);
    }
  };

  const unlink = () => {
    clearOffAccount(owner);
    setLinkedFor({ owner, account: null });
  };

  return (
    <Stack gap="xs" webHook="off-account">
      <Title order={2} size="h5">Open Food Facts account</Title>
      {account !== null ? (
        <>
          <Text>Linked as {account.userId}</Text>
          <div><Button variant="default" onPress={unlink}>Unlink</Button></div>
        </>
      ) : (
        <>
          <Text size="sm" c="dimmed">
            Link your Open Food Facts account to add products and photos from Stockbot. Your login stays on this device.
          </Text>
          <Form aria-label="Link Open Food Facts account" onSubmit={() => { void link(); }}>
            <Stack gap="sm" style={{ maxWidth: 320 }}>
              {error !== '' && <Alert color="red" variant="light" role="alert">{error}</Alert>}
              <TextInput
                label="Username"
                name="off-username"
                autoComplete="off"
                autoCapitalize="none"
                autoCorrect={false}
                spellCheck={false}
                value={username}
                onChangeText={setUsername}
                disabled={pending}
                required
              />
              <PasswordInput
                label="Password"
                name="off-password"
                autoComplete="current-password"
                value={password}
                onChangeText={setPassword}
                disabled={pending}
                required
              />
              <Button submit loading={pending}>Link account</Button>
            </Stack>
          </Form>
          <Text size="sm">
            <Anchor href={signUpUrl('openfoodfacts')} external>
              Create an account on Open Food Facts ↗
            </Anchor>
          </Text>
        </>
      )}
    </Stack>
  );
}
