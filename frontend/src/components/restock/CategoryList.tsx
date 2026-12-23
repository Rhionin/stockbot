import { useId, useState } from 'react';
import { Text, UnstyledButton } from '@stockbot/ui/primitives';
import type { CategorySummary } from '../../restock/types';
import { restockCopy } from '../../restock/copy';
import { categoryMeta, splitCategories } from './categoryOrder';
import './categoryList.css';

// react-native-web's view class sets flex-direction: column and loads after
// this stylesheet, so the row direction has to come from the style prop.
const rowStyle = { flexDirection: 'row', alignItems: 'center' } as const;

function CategoryRow({ category, onOpen }: { category: CategorySummary; onOpen: (id: string) => void }) {
  return (
    <UnstyledButton webHook="category-row" onPress={() => onOpen(category.id)} style={rowStyle}>
      <span className="category-row-main">
        <span className="category-row-name">{category.name}</span>
        <span className="category-row-sub">{categoryMeta(category, restockCopy.setTheirOwn)}</span>
      </span>
      <span className="category-row-value">
        <span className="category-row-target">{category.valueLabel}</span>
        <span className="category-row-sub">{category.sourceLabel}</span>
      </span>
      <svg className="category-row-chevron" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
        <path fill="currentColor" d="M9.4 6.4 8 7.8l4.2 4.2L8 16.2l1.4 1.4 5.6-5.6z" />
      </svg>
    </UnstyledButton>
  );
}

export function CategoryList({ categories, onOpen }: { categories: CategorySummary[]; onOpen: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const { shown, empty } = splitCategories(categories);
  return (
    <div className="category-list">
      <Text size="sm" c="dimmed">{restockCopy.categoryApplies}</Text>
      <div className="category-rows">
        {shown.map((category) => <CategoryRow key={category.id} category={category} onOpen={onOpen} />)}
        {empty.length > 0 && (
          <>
            <button
              type="button"
              className="category-empty-toggle"
              aria-expanded={open}
              aria-controls={panelId}
              onClick={() => setOpen((current) => !current)}
            >
              {open ? 'Hide empty categories' : `Show ${empty.length} empty ${empty.length === 1 ? 'category' : 'categories'}`}
            </button>
            <div id={panelId} hidden={!open} className="category-rows">
              {open && empty.map((category) => <CategoryRow key={category.id} category={category} onOpen={onOpen} />)}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
