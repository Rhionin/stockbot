import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  Alert,
  Button,
  Form,
  PasswordInput,
  Radio,
  RadioGroup,
  Stack,
  Text,
  TextInput,
  Title,
  useNarrow,
} from '@stockbot/ui/primitives';
import {
  PASSWORD_TOO_SHORT,
  hostedErrorSentence,
  inlineFailure,
  type InvitePreview,
  type RestockMode,
} from '@stockbot/shared/contract';
import { ApiError, acceptInvite, currentAuthSession, getSession, previewInvite } from '../../api/client';
import { formatInviteExpiresAt, HOUSEHOLD_RESTOCK_CHOICES } from '../household/operatorHouseholdCopy';
import { loginLede } from './loginStyles';
import './LoginPage.css';

export const InviteAcceptPage = ({
  code: codeProp,
  signedIn: signedInProp,
  onAccepted,
}: {
  code?: string;
  signedIn?: boolean;
  onAccepted?: () => void;
}) => {
  const params = useParams();
  const code = codeProp ?? params['code'] ?? '';
  const navigate = useNavigate();
  // On a phone every control on this page is a 44px touch target.
  const touch = useNarrow();
  const [preview, setPreview] = useState<InvitePreview | null>(null);
  const [error, setError] = useState('');
  const [signedIn, setSignedIn] = useState(signedInProp === true);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [householdName, setHouseholdName] = useState('');
  const [restockMode, setRestockMode] = useState<RestockMode>('auto');
  const [pending, setPending] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void previewInvite(code).then((body) => {
      if (!cancelled) setPreview(body);
    }).catch((requestError: unknown) => {
      if (cancelled) return;
      const hosted = requestError instanceof ApiError ? requestError.code : '';
      setError(hosted !== '' ? hostedErrorSentence(hosted) : (inlineFailure(requestError, hostedErrorSentence('invite_expired')) ?? ''));
    });
    if (signedInProp === undefined) {
      void getSession().then(() => {
        if (!cancelled) setSignedIn(currentAuthSession()?.kind === 'account');
      }).catch(() => undefined);
    }
    return () => {
      cancelled = true;
    };
  }, [code, signedInProp]);

  const submit = async () => {
    if (!signedIn && password.length < 10) {
      setError(PASSWORD_TOO_SHORT);
      return;
    }
    if (preview?.kind === 'start_household' && householdName.trim() === '') {
      setError('Enter a household name.');
      return;
    }
    setPending(true);
    setError('');
    try {
      await acceptInvite({
        code,
        ...(signedIn ? {} : { account: { name: name.trim(), email: email.trim(), password } }),
        ...(preview?.kind === 'start_household' ? { household: { name: householdName.trim(), restockMode } } : {}),
      });
      if (onAccepted) onAccepted();
      else void navigate('/');
    } catch (requestError) {
      const hosted = requestError instanceof ApiError ? requestError.code : '';
      setError(hosted !== '' ? hostedErrorSentence(hosted) : (inlineFailure(requestError, hostedErrorSentence('invite_expired')) ?? ''));
    } finally {
      setPending(false);
    }
  };

  return (
    <main className="login-screen invite-accept-page">
      <section className="login-card" aria-labelledby="invite-title">
        <Title id="invite-title" order={1} size="h2">
          {preview?.kind === 'start_household' ? 'Start a household' : 'Join a household'}
        </Title>
        {preview?.householdName && <Text ta="center" lh={1.45} style={loginLede}>{preview.householdName}</Text>}
        {preview?.invitedBy && <Text>Invited by {preview.invitedBy}</Text>}
        {preview && <Text testID="invite-expires">{formatInviteExpiresAt(preview.expiresAt)}</Text>}
        {error !== '' && <Alert color="red" variant="light" role="alert">{error}</Alert>}
        {preview && (
          <Form aria-label="Accept invite" onSubmit={() => { void submit(); }}>
            <Stack gap="sm">
              {!signedIn && (
                <>
                  <TextInput label="Name" value={name} onChangeText={setName} required disabled={pending} touch={touch} />
                  <TextInput label="Email" name="email" type="email" autoComplete="email" autoCapitalize="none" autoCorrect={false} spellCheck={false} value={email} onChangeText={setEmail} required disabled={pending} touch={touch} />
                  <PasswordInput name="password" autoComplete="new-password" label="Password" value={password} onChangeText={setPassword} required disabled={pending} touch={touch} />
                </>
              )}
              {preview.kind === 'start_household' && (
                <>
                  <TextInput label="Household name" value={householdName} onChangeText={setHouseholdName} required disabled={pending} touch={touch} />
                  <RadioGroup label="When a new item shows up" value={restockMode} onChange={(value) => setRestockMode(value as RestockMode)}>
                    <Stack gap="xs" mt="xs">
                      {HOUSEHOLD_RESTOCK_CHOICES.map((choice) => (
                        <Radio key={choice.value} value={choice.value} label={choice.label} touch={touch} />
                      ))}
                    </Stack>
                  </RadioGroup>
                </>
              )}
              <Button submit loading={pending} style={touch ? { minHeight: 44 } : undefined}>
                {preview.kind === 'start_household' ? 'Create household' : 'Join household'}
              </Button>
            </Stack>
          </Form>
        )}
      </section>
    </main>
  );
};
