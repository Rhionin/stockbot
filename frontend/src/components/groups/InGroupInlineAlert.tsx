import { Anchor, Text } from '@stockbot/ui/primitives';
import type { InGroupErrorMembers } from '@stockbot/shared/types';
import { groupGoalCopy } from './groupGoalCopy';

export function InGroupInlineAlert({ members }: { members: InGroupErrorMembers }) {
  return (
    <Text size="sm" c="red">
      {groupGoalCopy.inGroup}{' '}
      <Anchor to={`/groups/${members.groupId}#keep`} size="sm">
        {groupGoalCopy.openGroupSettings}
      </Anchor>
    </Text>
  );
}