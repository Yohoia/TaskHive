// Deterministic test-only OpenAI-compatible endpoint. Never used by the application.
import { createServer } from 'node:http';
export function modelServer(seen, options = {}) {
  const failedOnce = new Set();
  return createServer((req, res) => {
    let raw = ''; req.on('data', chunk => { raw += chunk; });
    req.on('end', () => {
      const body = JSON.parse(raw); seen.push(body);
      const lastUser = body.messages.findLastIndex(message => message.role === 'user');
      const content = body.messages[lastUser].content;
      const userText = typeof content === 'string' ? content : (content ?? []).map(part => part.text ?? '').join('');
      const prompt = JSON.stringify(content);
      const reviewing = userText.startsWith('TaskHive independent review');
      const merging = userText.startsWith('TaskHive merge conflict resolution.');
      const mergeMode = options.mergeMode?.(userText) ?? 'resolve';
      const questionFixture = userText.includes('question fixture');
      const questionAnswer = userText.startsWith('Q: ');
      const automaticRevision = userText.startsWith('Address this independent AI review');
      const failKey = reviewing ? /^Focus note: (.*)$/m.exec(userText)?.[1] : prompt;
      const toolReply = body.messages.slice(lastUser + 1).some(message => message.role === 'tool');
      const fail = prompt.includes('force provider failure') || (prompt.includes('fail once') && !failedOnce.has(failKey) && failedOnce.add(failKey));
      if (fail) { res.writeHead(400, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: { message: 'Deliberate test error', type: 'invalid_request_error' } })); return; }
      if (merging && mergeMode === 'fail') { res.writeHead(400, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: { message: 'Deliberate merge failure', type: 'invalid_request_error' } })); return; }
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const frame = (delta, finish = null) => res.write(`data: ${JSON.stringify({ id: 'test', object: 'chat.completion.chunk', created: 1, model: 'task-model', choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`);
      frame({ role: 'assistant' });
      if (userText.startsWith('Automatic watched-task update.')) {
        const ref = /\[#\d+\]\(todo:[^)]+\)/.exec(userText)?.[0] ?? '';
        frame({ content: `关注任务已更新，仍待人工确认。 ${ref}` }); frame({}, 'stop'); res.end('data: [DONE]\n\n'); return;
      }
      if (questionFixture && body.tools.some(t => t.function.name === 'ask_user')) {
        const questions = [
          { question: '选择存储方式？', header: '存储', options: [{ label: 'SQLite', description: '适合本机使用（推荐）' }, { label: 'PostgreSQL' }] },
          { question: '需要哪些能力？', multiSelect: true, options: [{ label: '搜索' }, { label: '导出' }] },
          { question: '数据保留多久？', options: [{ label: '7 天' }, { label: '30 天' }] },
        ];
        frame({ content: 'Please answer before I proceed.' });
        const calls = [['ask_user', { questions }]];
        if (body.tools.some(t => t.function.name === 'write')) calls.push(['write', { path: 'after-question.txt', content: 'must not run' }]);
        calls.forEach(([name, args], index) => frame({ tool_calls: [{ index, id: `question-${index}`, type: 'function', function: { name, arguments: JSON.stringify(args) } }] }));
        frame({}, 'tool_calls'); res.end('data: [DONE]\n\n'); return;
      }
      if (questionAnswer) {
        const chief = body.tools.some(t => t.function.name === 'projects');
        const coding = body.tools.some(t => t.function.name === 'bash');
        if (coding && !toolReply) { frame({ tool_calls: [{ index: 0, id: 'answer-write', type: 'function', function: { name: 'write', arguments: JSON.stringify({ path: 'answer.txt', content: userText }) } }] }); frame({}, 'tool_calls'); }
        else { frame({ content: chief ? 'Your answers are recorded. Waiting for your next request.' : coding ? 'Implemented your recorded answers.' : `Plan ready.\n<plan># Answered plan\n\n${userText}\n</plan>` }); frame({}, 'stop'); }
        res.end('data: [DONE]\n\n'); return;
      }
      if (userText.startsWith('withdraw:')) {
        if (!toolReply) { frame({ tool_calls: [{ index: 0, id: 'withdraw', type: 'function', function: { name: 'close_question', arguments: JSON.stringify({ docId: userText.slice(9), note: 'Resolved elsewhere' }) } }] }); frame({}, 'tool_calls'); }
        else { frame({ content: 'Withdrawal request handled.' }); frame({}, 'stop'); }
        res.end('data: [DONE]\n\n'); return;
      }
      // Chief confirm/input cards (src/server/cards.ts): "card fixture: <tool> <json args>" calls that
      // tool once; any other Chief turn without a scripted branch acknowledges the user's message.
      const chiefTurn = body.tools?.some(t => t.function.name === 'projects');
      const cardCall = /^card fixture: (\w+) (.*)$/s.exec(userText);
      if (chiefTurn && cardCall) {
        if (!toolReply) { frame({ tool_calls: [{ index: 0, id: 'card-call', type: 'function', function: { name: cardCall[1], arguments: cardCall[2] } }] }); frame({}, 'tool_calls'); }
        else { frame({ content: `Tool answered: ${body.messages.at(-1).content}` }); frame({}, 'stop'); }
        res.end('data: [DONE]\n\n'); return;
      }
      if (chiefTurn && !questionFixture && !questionAnswer && !userText.startsWith('withdraw:') && userText !== 'machine chief hold' && userText !== 'chief hold') {
        frame({ content: `Noted: ${userText}` }); frame({}, 'stop'); res.end('data: [DONE]\n\n'); return;
      }
      if (chiefTurn && userText === 'chief hold') {
        frame({ content: 'Holding' }); const timer = setInterval(() => frame({ content: '.' }), 100); res.on('close', () => clearInterval(timer)); return;
      }
      if (userText === 'machine chief hold') {
        frame({ content: 'Local Chief on registered worker' }); const timer = setInterval(() => frame({ content: '.' }), 100); res.on('close', () => clearInterval(timer)); return;
      }
      if (merging) {
        if (mergeMode === 'unresolved') {
          frame({ content: 'I claim this merge is clean. <merge_status>clean</merge_status>' }); frame({}, 'stop'); res.end('data: [DONE]\n\n'); return;
        }
        if (!toolReply) {
          const calls = [['read', { path: 'conflict.txt' }], ['write', { path: 'conflict.txt', content: mergeMode.endsWith('markers') ? '<<<<<<< HEAD\nagent\n=======\nuser\n>>>>>>> target\n' : 'agent\nuser\n' }]];
          if (mergeMode !== 'unstaged') calls.push(['bash', { command: mergeMode === 'committed-markers' ? 'git add -- conflict.txt && git -c user.name=Test -c user.email=test@local -c core.hooksPath=/dev/null commit -qm "incorrect model merge"' : 'git add -- conflict.txt && git diff --cached --check' }]);
          calls.forEach(([name, args], index) => frame({ tool_calls: [{ index, id: `merge-call-${index}`, type: 'function', function: { name, arguments: JSON.stringify(args) } }] }));
          frame({}, 'tool_calls'); res.end('data: [DONE]\n\n'); return;
        }
        if (mergeMode === 'slow') {
          frame({ content: 'Resolving the real merge conflict' });
          const timer = setInterval(() => {
            if ((options.mergeMode?.(userText) ?? 'resolve') !== 'slow') { clearInterval(timer); frame({ content: '. Resolution ready for human review. <merge_status>resolved</merge_status>' }); frame({}, 'stop'); res.end('data: [DONE]\n\n'); }
            else frame({ content: '.' });
          }, 50);
          res.on('close', () => clearInterval(timer)); return;
        }
        frame({ content: 'Preserved both agent and target changes. Review the updated diff. <merge_status>resolved</merge_status>' }); frame({}, 'stop'); res.end('data: [DONE]\n\n'); return;
      }
      const planning = !body.tools.some(tool => tool.function.name === 'bash');
      if ((reviewing && prompt.includes('slow review')) || (prompt.includes('slow task') && planning) || (prompt.includes('slow build task') && !planning && toolReply)) {
        frame({ content: reviewing ? 'Partial independent review' : planning ? 'Partial plan' : 'Partial implementation' }); const timer = setInterval(() => frame({ content: '.' }), 100); res.on('close', () => clearInterval(timer)); return;
      }
      if (!toolReply) {
        const tools = reviewing ? [['read', { path: /^Context file: (.+)$/m.exec(userText)[1] }]] : planning ? [['read', { path: 'README.md' }]] : automaticRevision ? [['write', { path: 'result.txt', content: 'reviewed\n' }]] : prompt.includes('shutdown shell task')
          ? [['bash', { command: 'printf started > shell-started.txt; sleep 2; printf late > shell-late.txt' }]] : prompt.includes('conflict task')
          ? [['write', { path: 'conflict.txt', content: 'agent\n' }]] : prompt.includes('Change result')
          ? [['edit', { path: 'result.txt', oldText: 'first', newText: 'second' }], ['bash', { command: 'cat result.txt' }]]
          : [['read', { path: 'README.md' }], ['edit', { path: 'README.md', oldText: '# Fixture', newText: '# Implemented fixture' }], ['write', { path: 'result.txt', content: 'first\n' }], ['bash', { command: 'node -e "if(require(\'fs\').readFileSync(\'result.txt\',\'utf8\')!==\'first\\n\')process.exit(1)"' }]];
        tools.forEach(([name, args], index) => frame({ tool_calls: [{ index, id: `call-${index}`, type: 'function', function: { name, arguments: JSON.stringify(args) } }] }));
        frame({}, 'tool_calls');
      } else {
        // Plan turns answer the original's <plan> block (parsePlanOutput); implement turns name their commit.
        const plan = `# Plan\n\n1. Read README.md.\n2. Write result.txt.\n3. Run a Node verification.${prompt.includes('Refine') ? '\n4. Refine the verification steps.' : ''}`;
        frame({ content: reviewing ? '# Independent review findings\n\nRefine verification and check edge cases before accepting the task.' : planning ? `Plan ready.\n\n<plan>\n${plan}\n</plan>` : 'Implemented and verified the requested file changes.\n<commit_message>feat: fixture change</commit_message>' }); frame({}, 'stop');
      }
      res.end('data: [DONE]\n\n');
    });
  });
}
