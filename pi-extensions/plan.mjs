// The Plan tool (GLOSSARY.md: Plan). pidrassil gives it to the pi it starts for a chat (`pi -e`, see docs/adr/0007),
// when the keeper's "Plan" setting is on. The tool does nothing but answer: its arguments are the Plan, and the page
// shows the latest one of the Run that is working (public/plan.js). A pi extension, not a keeper module: no imports,
// so it loads the same on every machine the keeper copies itself to.
export default function (pi) {
  pi.registerTool({
    name: 'plan',
    label: 'Plan',
    description: 'Show the user what you are doing in a task with several steps: the goal in one sentence, the steps '
      + 'with the finished ones marked done, and what you are doing right now. The user sees the latest plan above '
      + 'the chat while you work. Send the whole plan each time.',
    promptSnippet: 'Show the user your plan for a task with several steps, and where you are in it',
    promptGuidelines: [
      'Before the first tool call of a task that needs three or more steps (files to change or make, commands to run), call plan with a one-sentence goal, every step, and what you do first. The user watches the latest plan above the chat; it is how they follow your work.',
      'Each time a step is finished, call plan again before starting the next one: the same steps with the finished ones marked done (add or change steps if the plan changed), and the new now. Skip plan only for a question or a change of one or two steps.',
    ],
    parameters: {
      type: 'object',
      properties: {
        goal: { type: 'string', description: 'What this task is for, in one sentence' },
        now: { type: 'string', description: 'What you are doing right now, in a few words' },
        steps: {
          type: 'array',
          description: 'Every step of the task, in order',
          items: {
            type: 'object',
            properties: { text: { type: 'string', description: 'The step, one short line' }, done: { type: 'boolean', description: 'Whether it is finished' } },
            required: ['text', 'done'],
          },
        },
      },
      required: ['goal', 'now', 'steps'],
    },
    async execute(toolCallId, params) {
      const steps = Array.isArray(params?.steps) ? params.steps : [];
      return { content: [{ type: 'text', text: `Plan shown to the user: ${steps.filter(s => s?.done).length} of ${steps.length} steps done.` }], details: {} };
    },
  });
}
