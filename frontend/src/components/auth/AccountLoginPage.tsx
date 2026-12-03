import { useState } from 'react';
import { Alert, Anchor, Button, Form, PasswordInput, Stack, Text, TextInput, Title } from '@stockbot/ui/primitives';
import {
  HOSTED_ERROR_SENTENCES,
  PASSWORD_TOO_SHORT,
  SETUP_PATH,
  hostedErrorSentence,
  inlineFailure,
  type HostedErrorCode,
} from '@stockbot/shared/contract';
import { ApiError, loginAccount } from '../../api/client';
import { loginBrand, loginLede } from './loginStyles';

export interface AccountLoginPageProps {
  initialError?: string;
  onSignedIn: () => void;
}

function failureText(error: unknown): string {
  if (error instanceof ApiError && error.code in HOSTED_ERROR_SENTENCES) {
    return hostedErrorSentence(error.code as HostedErrorCode);
  }
  return inlineFailure(error, hostedErrorSentence('unauthorized')) ?? '';
}

export const AccountLoginPage = ({
  initialError = '',
  onSignedIn,
}: AccountLoginPageProps) => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState(initialError);
  const [pending, setPending] = useState(false);

  const submitAccount = async () => {
    if (password.length < 10) {
      setError(PASSWORD_TOO_SHORT);
      return;
    }
    setPending(true);
    setError('');
    try {
      await loginAccount({ email: email.trim(), password });
      onSignedIn();
    } catch (requestError) {
      setError(failureText(requestError));
    } finally {
      setPending(false);
    }
  };

  return (
    <main className="login-screen">
      <section className="login-card" aria-labelledby="login-title">
        <img className="login-logo" src="/brand/logo.png" alt="" />
        <Title id="login-title" order={1} size="h2" ta="center" style={loginBrand}>Stockbot</Title>
        <Text ta="center" lh={1.45} style={loginLede}>Sign in with your email and password.</Text>
        <Form aria-label="Sign in" onSubmit={() => { void submitAccount(); }} style={{ marginTop: 28 }}>
          <Stack gap="sm">
            {error !== '' && <Alert color="red" variant="light" role="alert">{error}</Alert>}
            <TextInput
              label="Email"
              name="email"
              type="email"
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect={false}
              spellCheck={false}
              size="lg"
              value={email}
              onChangeText={setEmail}
              disabled={pending}
              required
            />
            <PasswordInput
              label="Password"
              name="password"
              autoComplete="current-password"
              size="lg"
              value={password}
              onChangeText={setPassword}
              disabled={pending}
              required
            />
            <Button submit size="lg" fullWidth loading={pending} style={{ marginTop: 4 }}>Sign in</Button>
          </Stack>
        </Form>
        <Text ta="center" lh={1.45} style={{ marginTop: 22 }}>
          <Anchor href={SETUP_PATH} fw={700}>Set up Stockbot</Anchor>
        </Text>
      </section>
    </main>
  );
};
