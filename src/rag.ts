export function splitChunks(text: string): string[] {
  if (!text.trim()) return [];
  const lines = text.split(/\r?\n/);
  let chunks: string[] = [];
  let current: string[] = [];
  for (const line of lines) {
    if (line.trim().startsWith("## ") && current.length) {
      chunks.push(current.join("\n").trim());
      current = [line];
    } else {
      current.push(line);
    }
  }
  if (current.length) chunks.push(current.join("\n").trim());

  if (chunks.length <= 1) {
    chunks = [];
    const patterns = [
      /^\d+[.、:：]/,
      /故障\s*\d+[：:]/,
      /问题\s*\d+[：:]/,
      /Q\s*\d+[.、:：]/i,
      /常见问题\s*\d+[：:]/,
    ];
    const splitIndices = [0];
    lines.forEach((line, index) => {
      if (patterns.some((pattern) => pattern.test(line.trim())) && index > splitIndices[splitIndices.length - 1]) {
        splitIndices.push(index);
      }
    });
    if (splitIndices.length > 1) {
      for (let i = 0; i < splitIndices.length; i++) {
        const start = splitIndices[i];
        const end = i + 1 < splitIndices.length ? splitIndices[i + 1] : lines.length;
        const block = lines.slice(start, end).join("\n").trim();
        if (block) chunks.push(block);
      }
    } else {
      chunks = text.split(/\n\n+/).map((part) => part.trim()).filter(Boolean);
    }
  }

  const finalChunks: string[] = [];
  for (const chunk of chunks) {
    if (chunk.length > 300) {
      const subChunks = chunk.split(/\n\n+/).map((part) => part.trim()).filter(Boolean);
      let temp = "";
      for (const sub of subChunks) {
        if (temp && temp.length + sub.length > 300) {
          finalChunks.push(temp.trim());
          temp = sub;
        } else {
          temp = temp ? `${temp}\n\n${sub}` : sub;
        }
      }
      if (temp) finalChunks.push(temp.trim());
    } else if (chunk) {
      finalChunks.push(chunk);
    }
  }
  return finalChunks.filter(Boolean);
}

export function countChunks(text: string): number {
  return splitChunks(text).length;
}

function tokenize(text: string): Set<string> {
  const lowered = text.toLowerCase().trim();
  const en = lowered.match(/[a-z0-9_]{2,}/g) || [];
  const zh = (lowered.match(/[\u4e00-\u9fa5]/g) || []).join("");
  const zhTokens = zh.length >= 2
    ? Array.from({ length: zh.length - 1 }, (_, i) => zh.slice(i, i + 2))
    : zh ? [zh] : [];
  return new Set([...en, ...zhTokens]);
}

function score(question: string, chunk: string): number {
  const q = tokenize(question);
  const c = tokenize(chunk);
  if (!q.size || !c.size) return 0;
  let overlap = 0;
  for (const token of q) if (c.has(token)) overlap += 1;
  return overlap / Math.sqrt(q.size);
}

export function retrieveContextFromText(question: string, kbText: string, topK = 3): string {
  if (!kbText) return "";
  const chunks = splitChunks(kbText);
  if (!chunks.length) return "";
  const selected = chunks
    .map((chunk) => ({ chunk, score: score(question, chunk) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, topK)
    .filter((item) => item.score > 0)
    .map((item) => item.chunk);
  if (!selected.length) return "";
  return selected.join("\n\n---\n\n");
}
