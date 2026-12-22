/**
 * D5: the payment category subtree is the category itself plus every
 * descendant at any depth through `Category.parentId`, cycle-guarded by a
 * visited set. Pure TypeScript, Prisma-free.
 */
export interface CategoryTreeRow {
  id: string;
  parentId?: string | null;
}

export function collectCategorySubtreeIds(
  rootId: string,
  categories: readonly CategoryTreeRow[],
): string[] {
  const childrenByParent = new Map<string, string[]>();
  for (const category of categories) {
    if (!category.parentId) {
      continue;
    }
    const siblings = childrenByParent.get(category.parentId) ?? [];
    siblings.push(category.id);
    childrenByParent.set(category.parentId, siblings);
  }

  const visited = new Set<string>([rootId]);
  const queue: string[] = [rootId];
  while (queue.length > 0) {
    const current = queue.shift();
    if (current === undefined) {
      break;
    }
    for (const child of childrenByParent.get(current) ?? []) {
      if (!visited.has(child)) {
        visited.add(child);
        queue.push(child);
      }
    }
  }

  return [...visited];
}
