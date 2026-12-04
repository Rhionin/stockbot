import { Button, Group, Stack, Text } from '@stockbot/ui/primitives';
import type { GroupTarget, TargetConflictMember } from '@stockbot/shared/types';
import { conflictLine, targetChoices, type GroupSupply } from './copy';

export interface TargetConflictPromptProps {
  group: GroupSupply | null;
  members: TargetConflictMember[];
  amountAvailable?: boolean;
  amountUnit?: 'oz' | 'fl oz' | null;
  onChoose: (target: GroupTarget) => void;
  onCancel: () => void;
}

export const TargetConflictPrompt = ({ group, members, amountAvailable, amountUnit, onChoose, onCancel }: TargetConflictPromptProps) => {
  const choices = targetChoices(group, members, { amountAvailable, amountUnit });
  return (
    <Stack gap={4}>
      <Text size="sm" fw={600}>
        These products have their own supply setting. Which should the whole group use?
      </Text>
      {members.map((member) => (
        <Text key={member.productId} size="sm">{conflictLine(member)}</Text>
      ))}
      <Group gap="xs" wrap="wrap">
        {choices.map((choice) => (
          <Button key={choice.label} size="xs" variant="light" onPress={() => onChoose(choice.target)}>
            {choice.label}
          </Button>
        ))}
        <Button size="xs" variant="default" onPress={onCancel}>Cancel</Button>
      </Group>
    </Stack>
  );
};
