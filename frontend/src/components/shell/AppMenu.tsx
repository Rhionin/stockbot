import { useCallback, useEffect, useState } from 'react';
import { Badge, Burger, Indicator, Menu, MenuDivider, MenuItem, MenuLabel } from '@stockbot/ui/primitives';
import { useNavigate } from 'react-router-dom';
import { listSuggestions } from '../../api/client';
import { useHouseholdSession } from '../auth/householdSession';
import { BuildStamp } from '../build/BuildStamp';
import { inlineFailure } from '@stockbot/shared/contract';

export interface AppMenuProps {
  onCredentialsChanged: () => void;
}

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
      try {
        const cards = await listSuggestions();
        setSuggestionCount(cards.length);
      } catch {
        setSuggestionCount(0);
      }
    } catch (requestError) {
      setLoadError(inlineFailure(requestError, 'Unable to load store settings.') ?? '');
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    void Promise.resolve().then(reload);
  }, [reload]);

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
          <Burger {...props} webHook="app-menu-button" opened={opened} aria-label="Menu" />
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
          <MenuItem onPress={() => void navigate('/households')}>Other households</MenuItem>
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
