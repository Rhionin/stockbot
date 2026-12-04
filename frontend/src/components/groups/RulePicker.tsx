import { useState } from 'react';
import { Button, Drawer, Radio, RadioGroup, Select, Stack, Text } from '@stockbot/ui/primitives';
import { setGroupRule } from '../../api/client';
import { ruleChoices } from './copy';
import { inlineFailure } from '@stockbot/shared/contract';

export interface RulePickerGroup {
  id: string;
  rule: string;
  pinnedProductId?: string;
  members: { productId: string; name: string }[];
}

export const RulePicker = ({
  group,
  opened,
  onClose,
  onSaved,
}: {
  group: RulePickerGroup;
  opened: boolean;
  onClose: () => void;
  onSaved: () => void;
}) => {
  const [rule, setRule] = useState(group.rule);
  const [pin, setPin] = useState(group.pinnedProductId ?? '');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const memberOptions = group.members.map((member) => ({ value: member.productId, label: member.name }));
  const productLabel = rule === 'favorite' ? 'Product' : 'If no price is known';
  const namesAProduct = rule !== 'same_as_ran_out' && rule !== 'favor_variety';

  const save = async () => {
    setSaving(true);
    setError('');
    try {
      const pinnedProductId = namesAProduct ? pin : '';
      await setGroupRule(group.id, rule, pinnedProductId, true);
      onSaved();
      onClose();
    } catch (requestError) {
      setError(inlineFailure(requestError, 'Unable to save the rule.') ?? '');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Drawer
      opened={opened}
      onClose={onClose}
      title="What to buy next"
      size="xl"
      webHook="rule-sheet"
    >
      <Stack gap="md" style={{ paddingBottom: 16 }}>
        <RadioGroup value={rule} onChange={setRule}>
          <Stack gap="sm">
            {ruleChoices.map((choice) => (
              <Stack key={choice.id} gap={0}>
                <Radio value={choice.id} label={choice.label} description={choice.hint} />
                {rule === choice.id && choice.id !== 'same_as_ran_out' && choice.id !== 'favor_variety' && (
                  <Select
                    webHook="rule-choice-extra"
                    aria-label={productLabel}
                    placeholder={productLabel}
                    data={memberOptions}
                    value={pin === '' ? null : pin}
                    onChange={(value) => setPin(value ?? '')}
                    allowDeselect={choice.id === 'best_deal'}
                  />
                )}
              </Stack>
            ))}
          </Stack>
        </RadioGroup>
        <p className="rule-skip-note">Products marked "Don't restock" are skipped.</p>
        {error !== '' && <Text size="sm" c="red">{error}</Text>}
        <Button color="dark" onPress={() => void save()} loading={saving} disabled={rule === 'favorite' && pin === ''}>
          Save
        </Button>
      </Stack>
    </Drawer>
  );
};
