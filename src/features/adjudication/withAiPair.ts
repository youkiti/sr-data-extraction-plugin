import { isConsultAction, type Decision } from '../../domain/decision';
import { isEntityInstanceDeclaration } from '../verification/instanceDeclarations';

/** 相談前の両者の判定がすべて AI を見ながらの検証か。 */
export function isBothWithAi(a: readonly Decision[], b: readonly Decision[]): boolean {
  return [a, b].every((rows) => {
    const own = rows.filter((row) => !isConsultAction(row.action) && !isEntityInstanceDeclaration(row));
    return own.length > 0 && own.every((row) => row.annotatorType === 'human_with_ai');
  });
}
