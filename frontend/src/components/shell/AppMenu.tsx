import { useCallback, useEffect, useState } from 'react';
import { Badge, Burger, Indicator, Menu, MenuDivider, MenuItem, MenuLabel } from '@stockbot/ui/primitives';
import { useNavigate } from 'react-router-dom';
import { listSuggestions } from '../../api/client';
import { useHouseholdSession } from '../auth/householdSession';
import { useLiveHint } from '../household/liveHints';
import { BuildStamp } from '../build/BuildStamp';
import { inlineFailure } from '@stockbot/shared/contract';

export interface AppMenuProps {
  onCredentialsChanged: () => void;
}

const LIVE_TYPES = ['stock'] as const;

const suggestionReviewLabel = (count: number) =>
  `Review ${count} group ${count === 1 ? 'suggestion' : 'suggestions'}`;

export const AppMenu = ({ onCredentialsChanged }: AppMenuProps) => {
  onCredentialsChanged;
  const navigate = useNavigate();
  const session = useHouseholdSession();
  const [opened, setOpened] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [suggestionCount, setSuggestionCount] = useState(0);

  const reload = useCallback(async () => {
    try {
      setLoadError('');
      const cards = await listSuggestions();
      setSuggestionCount(cards.length);
    } catch (requestError) {
      setLoadError(inlineFailure(requestError, 'Unable to load store settings.') ?? '');
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    void Promise.resolve().then(reload);
  }, [reload]);

  useEffect(() => {
    const refresh = () => { void reload(); };
    window.addEventListener('stockbot:item-changed', refresh);
    return () => window.removeEventListener('stockbot:item-changed', refresh);
  }, [reload]);
  useLiveHint(LIVE_TYPES, () => { void reload(); }, 60_000);

  const stage1 = session.auth?.kind === 'account';

  return (
    <Menu
      onOpenChange={(next) => {
        setOpened(next);
        if (next) void reload();
      }}
      position="bottom-end"
      dropdownWebHook="app-menu-dropdown"
      target={(props) => (
        <Indicator disabled={suggestionCount === 0} label={suggestionCount} size={16} color="red" offset={12}>
          <Burger {...props} webHook="app-menu-button" opened={opened} aria-label={suggestionCount > 0 ? `Menu, ${suggestionCount} group ${suggestionCount === 1 ? 'suggestion' : 'suggestions'}` : 'Menu'} />
        </Indicator>
      )}
    >
      {suggestionCount > 0 && (
        <MenuItem
          webHook="app-menu-suggestions"
          rightSection={(
            <Badge webHook="app-menu-suggestion-count" color="red" variant="filled" size="sm" aria-hidden>
              {suggestionCount}
            </Badge>
          )}
          onPress={() => void navigate('/inventory?review=1')}
        >
          {suggestionReviewLabel(suggestionCount)}
        </MenuItem>
      )}
      {!loaded && loadError === '' && (
        <MenuItem disabled>Loading menu</MenuItem>
      )}
      {loaded && loadError !== '' && (
        <MenuItem disabled>{loadError}</MenuItem>
      )}
      <MenuItem onPress={() => void navigate('/inventory?filter=groups&rescan=1')}>Look for more groups</MenuItem>
      <MenuItem onPress={() => void navigate('/diagnostics')}>Diagnostics</MenuItem>
      {stage1 && (
        <>
          <MenuItem onPress={() => void navigate('/household')}>Household</MenuItem>
          <MenuItem onPress={() => void navigate('/households')}>Switch household</MenuItem>
          <MenuItem onPress={() => void navigate('/devices')}>Devices</MenuItem>
        </>
      )}
      <div className="app-menu-about">
        <MenuDivider />
        <MenuItem onPress={() => void navigate('/settings')}>Settings</MenuItem>
        <MenuLabel webHook="app-menu-about-label">Build</MenuLabel>
        <div className="app-menu-build">
          <BuildStamp />
        </div>
      </div>
      {session.required && (
        <MenuItem onPress={() => session.logout()}>Log out</MenuItem>
      )}
    </Menu>
  );
};
