import { useState } from 'react';
import { Alert, Anchor, Button, Form, PasswordInput, Stack, Text, TextInput, Title } from '@stockbot/ui/primitives';
import { webStyle } from '@stockbot/ui/theme';
import { CODE_NOT_FOUND, PASSWORD_TOO_SHORT, SETUP_CODE_REJECTED_SENTENCE, hostedErrorSentence, inlineFailure } from '@stockbot/shared/contract';
import { ApiError, getLiveConfig, submitSetup } from '../../api/client';
import { loginBrand, loginLede } from './loginStyles';
import './LoginPage.css';

// The sign-in link after setup is a 44px-tall touch target.
const readyLink = [{ minHeight: 44 }, webStyle({ display: 'inline-flex', alignItems: 'center' })];

export const SetupPage = () => {
  const [setupCode, setSetupCode] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [recover, setRecover] = useState(false);
  const [error, setError] = useState('');
  const [ready, setReady] = useState('');
  const [signInHref, setSignInHref] = useState('/');
  const [pending, setPending] = useState(false);

  const submit = async () => {
    if (password.length < 10) {
      setError(PASSWORD_TOO_SHORT);
      return;
    }
    setPending(true);
    setError('');
    try {
      await submitSetup(recover
        ? { setupCode: setupCode.trim(), email: email.trim(), newPassword: password }
        : { setupCode: setupCode.trim(), name: name.trim(), email: email.trim(), password });
      let next = '';
      try {
        const config = await getLiveConfig();
        next = config.appBaseUrl ?? '';
      } catch {
        next = '';
      }
      setSignInHref(next || '/');
      setReady(next === ''
        ? 'The account is ready. Sign-in is not set up on this server yet.'
        : `The account is ready. Sign in at ${next}.`);
    } catch (requestError) {
      const code = requestError instanceof ApiError ? requestError.code : '';
      setError(code === CODE_NOT_FOUND ? SETUP_CODE_REJECTED_SENTENCE : code !== '' ? hostedErrorSentence(code) : (inlineFailure(requestError, hostedErrorSentence('not_found')) ?? ''));
    } finally {
      setPending(false);
    }
  };

  return (
    <main className="login-screen">
      <section className="login-card" aria-labelledby="setup-title">
        <Title id="setup-title" order={1} size="h2" ta="center" style={loginBrand}>Set up Stockbot</Title>
        <Text ta="center" lh={1.45} style={loginLede}>
          {recover
            ? 'Enter the recovery code from the server, then choose a new password.'
            : 'Enter the setup code from the server, then create the admin account.'}
        </Text>
        {ready !== '' ? (
          <Stack gap="sm" align="center" style={{ marginTop: 28 }}>
            <Text role="status" ta="center">{ready}</Text>
            <Anchor href={signInHref} fw={700} style={readyLink}>Sign in</Anchor>
          </Stack>
        ) : (
          <Form aria-label="Setup" onSubmit={() => { void submit(); }}>
            <Stack gap="sm">
              {error !== '' && <Alert color="red" variant="light" role="alert">{error}</Alert>}
              <TextInput label="Setup code" value={setupCode} onChangeText={setSetupCode} required disabled={pending} />
              {!recover && (
                <TextInput label="Name" value={name} onChangeText={setName} required disabled={pending} />
              )}
              <TextInput label="Email" name="email" type="email" value={email} onChangeText={setEmail} required disabled={pending} autoComplete="username" autoCapitalize="none" autoCorrect={false} spellCheck={false} />
              <PasswordInput name="password" autoComplete="new-password" label={recover ? 'New password' : 'Password'} value={password} onChangeText={setPassword} required disabled={pending} />
              <Button submit loading={pending}>Save account</Button>
              <Button variant="subtle" onPress={() => setRecover((current) => !current)}>
                {recover ? 'This is a first account' : 'I already have an account'}
              </Button>
            </Stack>
          </Form>
        )}
      </section>
    </main>
  );
};
