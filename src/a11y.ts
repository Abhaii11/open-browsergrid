export interface RawAXNode {
  nodeId: string;
  ignored?: boolean;
  role?: { value?: string };
  name?: { value?: string };
  value?: { value?: unknown };
  properties?: Array<{ name: string; value?: { value?: unknown } }>;
  childIds?: string[];
}

export interface CompactAXNode {
  index: number;
  role: string;
  name: string;
  value?: string;
}

const SKIP_ROLES = new Set(['none', 'generic', 'InlineTextBox', 'LineBreak']);

/**
 * Converts CDP `Accessibility.getFullAXTree` output into a compact,
 * token-efficient list and text representation for LLM agents.
 */
export function formatAccessibilityTree(rawNodes: RawAXNode[]): {
  nodes: CompactAXNode[];
  text: string;
} {
  const nodes: CompactAXNode[] = [];
  const lines: string[] = [];

  for (const raw of rawNodes) {
    if (raw.ignored) continue;
    const role = raw.role?.value || '';
    if (!role || SKIP_ROLES.has(role)) continue;

    const name = typeof raw.name?.value === 'string' ? raw.name.value.trim() : '';
    const val =
      raw.value?.value !== undefined && raw.value?.value !== null
        ? String(raw.value.value).trim()
        : undefined;

    // Skip unnamed containers unless they carry a value
    if (!name && !val && role !== 'RootWebArea') continue;

    const index = nodes.length + 1;
    nodes.push({
      index,
      role,
      name,
      ...(val ? { value: val } : {}),
    });

    const parts = [`[${index}]`, role];
    if (name) parts.push(`"${name}"`);
    if (val) parts.push(`value="${val}"`);
    lines.push(parts.join(' '));
  }

  return {
    nodes,
    text: lines.join('\n'),
  };
}
