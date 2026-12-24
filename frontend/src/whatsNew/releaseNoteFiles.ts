// A new file in docs/release-notes is a new glob match at the next build, so adding a week needs no code change.
export const releaseNoteFiles: Record<string, string> = import.meta.glob('@release-notes/[0-9]*.md', {
  query: '?url',
  import: 'default',
  eager: true,
});
