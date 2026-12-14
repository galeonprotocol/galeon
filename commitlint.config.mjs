// Lines that credit an AI tool as author. Human co-authors stay allowed.
const AI_ATTRIBUTION =
  /^(co-authored-by:.*(claude|anthropic|copilot|openai|chatgpt|codex|cursor|gemini|devin)|.*generated (with|by) .*(claude|copilot|chatgpt|codex|cursor|gemini|ai)\b|claude-session:)/im

export default {
  extends: ['@commitlint/config-conventional'],
  plugins: [
    {
      rules: {
        'no-ai-attribution': ({ raw }) => [
          !AI_ATTRIBUTION.test(raw ?? ''),
          'remove AI attribution lines (Co-Authored-By an AI tool, "Generated with ...")',
        ],
      },
    },
  ],
  rules: {
    // Enforce lowercase for type and scope
    'type-case': [2, 'always', 'lower-case'],
    'scope-case': [2, 'always', 'lower-case'],
    // Max 72 chars for subject (GitHub truncates at 72)
    'header-max-length': [2, 'always', 72],
    'no-ai-attribution': [2, 'always'],
  },
}
