import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Alert, Button, Form, PasswordInput, Stack, Text, Title } from '@stockbot/ui/primitives';
import { PASSWORD_TOO_SHORT, hostedErrorSentence, inlineFailure } from '@stockbot/shared/contract';
import { ApiError, resetPassword } from '../../api/client';
import { loginLede } from './loginStyles';

export const ResetPasswordPage = ({ code: codeProp }: { code?: string }) => {
  const params = useParams();
  const code = codeProp ?? params['code'] ?? '';
  const navigate = useNavigate();
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);

  const submit = async () => {
    if (password.length < 10) {
      setError(PASSWORD_TOO_SHORT);
      return;
    }
    setPending(true);
    setError('');
    try {
      await resetPassword({ code, password });
      void navigate('/');
    } catch (requestError) {
      const hosted = requestError instanceof ApiError ? requestError.code : '';
      setError(hosted !== '' ? hostedErrorSentence(hosted) : (inlineFailure(requestError, hostedErrorSentence('reset_expired')) ?? ''));
    } finally {
      setPending(false);
    }
  };

  return (
    <main className="login-screen">
      <section className="login-card" aria-labelledby="reset-title">
        <Title id="reset-title" order={1} size="h2">Choose a new password</Title>
        <Text ta="center" lh={1.45} style={loginLede}>This link works once.</Text>
        <Form aria-label="Reset password" onSubmit={() => { void submit(); }}>
          <Stack gap="sm">
            {error !== '' && <Alert color="red" variant="light" role="alert">{error}</Alert>}
            <PasswordInput name="password" autoComplete="new-password" label="New password" value={password} onChangeText={setPassword} required disabled={pending} />
            <Button submit loading={pending}>Save password</Button>
          </Stack>
        </Form>
      </section>
    </main>
  );
};
