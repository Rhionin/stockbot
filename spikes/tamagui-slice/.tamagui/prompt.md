# Tamagui Configuration

This document provides an overview of the Tamagui configuration for this project.

## Configuration Settings

**IMPORTANT:** These settings affect how you write Tamagui code in this project.

### Style value syntax

Both string and object style value syntax are allowed.

## Flat Value Grammar

Conditional style values follow this grammar:

```txt
value  := base? clause*
clause := modifier(:modifier)*:payload
```

- No `$` sigils: bare token names (`bg="background"`, not `bg="$background"`).
- Kebab-case theme names: `background-hover`, `border-color`, `shadow-color`.
- Numbers are px: `p={4}` is 4px, while `p="4"` is space token 4.
- Specificity precedence: platform (`ios:` > `native:` > bare) > condition count > category (media < container < theme < group < state).

Both forms are allowed:

```tsx
// string form
<View background="background hover:background-hover dark:blue-500" padding="4 sm:6 max-sm:2" />

// object form
<View background={{ default: 'background', hover: 'background-hover', dark: 'blue-500' }} padding={{ default: '4', sm: '6', 'max-sm': '2' }} />
```

## Shorthand Properties

These shorthand properties are available for styling:



## Themes

- `dark`
- `light`

Theme names above are exact configured names. Nested themes resolve relative to their parent. Use an explicit theme boundary in a component skin.

### Theme Usage

```tsx
<Theme name="dark">
  <Button>Uses this theme</Button>
</Theme>
```

**Accessing theme values:**

Components access theme values by their bare names:

```tsx
// string form
<View background="background hover:background-hover" color="color" />

// object form
<View background={{ default: 'background', hover: 'background-hover' }} color={{ default: 'color' }} />
```

**Special props:**

- `theme="inverse"`: Uses the opposite light or dark sub-theme
## Tokens

Tokens are design system values referenced by their bare names.

### Space Tokens

- `-xs`: -9.375
- `0`: 0
- `lg`: 18.75
- `md`: 15
- `sm`: 11.25
- `xl`: 30
- `xs`: 9.375

### Size Tokens

- `0`: 0
- `lg`: 18.75
- `md`: 15
- `sm`: 11.25
- `xl`: 30
- `xs`: 9.375

### Radius Tokens

- `0`: 0
- `full`: 999
- `lg`: 15
- `md`: 7.5
- `sm`: 3.75
- `xl`: 30
- `xs`: 1.875

### Z-Index Tokens

- `0`: 0
- `1`: 100
- `2`: 200

### Token Usage

Tokens can be used in component props by their bare names:

```tsx
// String form
<View padding="4 sm:6" width="10 sm:12" background="background" />

// Object form
<View padding={{ default: '4', sm: '6' }} width={{ default: '10', sm: '12' }} background={{ default: 'background' }} />

// Space and radius tokens
<View gap="2" margin="3" height="6" borderRadius="md" />
```

## Media Queries

Available responsive breakpoints:


### Media Query Usage

Media queries can be used as style props or with the `useMedia` hook:

## Fonts

Available font families:

- body
- heading

## Animations

Available animation presets:

- quick

## Components

Available named exports (import these names directly):

- AlertDialogAction
- AlertDialogCancel
- AlertDialogContent
- AlertDialogDescription
- AlertDialogDestructive
- AlertDialogOverlay
- AlertDialogTitle
- AlertDialogTrigger
- Anchor
- AvatarFallback
- AvatarFrame
- Button
- ButtonText
- Card
- CardBackground
- CardFooter
- CardHeader
- Checkbox
- CheckboxIndicator
- Circle
- CollapsibleContent
- CollapsibleTrigger
- DialogClose
- DialogContent
- DialogDescription
- DialogOverlay
- DialogTitle
- DialogTrigger
- Em
- EnsureFlexed
- Field
- FieldDescriptionFrame
- FieldErrorFrame
- FieldItemFrame
- FieldLabelFrame
- Fieldset
- Form
- FormTrigger
- Group
- H1
- H2
- H3
- H4
- H5
- H6
- Heading
- Image
- Input
- Label
- ListItem
- ListItemSubtitle
- ListItemText
- ListItemTitle
- Paragraph
- PopoverArrow
- PopoverContent
- PopperAnchor
- Progress
- ProgressIndicator
- RadioGroup
- RadioGroupIndicator
- RadioGroupItem
- Range
- ScrollView
- SelectGroup
- SelectIcon
- SelectIndicator
- SelectItem
- SelectItemIndicator
- SelectItemText
- SelectLabel
- SelectScrollDownButton
- SelectScrollUpButton
- SelectSeparator
- SelectTrigger
- SelectValue
- SelectViewport
- Separator
- SheetBackground
- SheetContainer
- SheetOverlay
- SheetScrollView
- SizableText
- SliderActive
- SliderFrame
- SliderThumb
- SliderTrack
- Spacer
- Span
- Spinner
- Square
- Strong
- Switch
- SwitchThumb
- Tabs
- TabsContent
- TabsList
- TabsTab
- Text
- TextArea
- Thumb
- ToastAction
- ToastClose
- ToastDescription
- ToastItem
- ToastTitle
- Track
- View
- VisuallyHidden
- XGroup
- XStack
- YGroup
- YStack
- ZStack

