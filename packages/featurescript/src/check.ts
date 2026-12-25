// Finds mistakes in FeatureScript before Onshape sees them. Many of the rules follow FRCDesignApp's
// language server (MIT, Alex Kempen; see ../NOTICE.md). A rule stays silent when it cannot be sure.
import { checkCalls } from './check-calls.ts';
import { checkFeatures } from './check-features.ts';
import { checkIds } from './check-ids.ts';
import { checkNames } from './check-names.ts';
import { type Finding, Report } from './report.ts';
import { stdVersion } from './std.ts';
import { Studio, type Studios } from './studio.ts';

/**
 * The mistakes in a Feature Studio's text, in order. Without `studios`, what other studios bring is
 * unknown, so checks that depend on it stay silent. After a syntax error that hides part of the text, only
 * syntax is checked: what the rest seems to lack may be in that part.
 */
export function check(text: string, studios?: Studios): Finding[] {
  const studio = Studio.open(text, studios);
  const report = new Report(studio);
  const { problems, program, lost } = studio.source;
  for (const { rule, message, start, end } of problems) report.add(rule, { start, end }, message, rule === 'syntax' ? 'error' : 'warning');
  if (program.version === undefined) {
    report.add('version-line', { start: 0, end: 0 }, `Start the file with the version of std it is for, such as: FeatureScript ${stdVersion};`);
  }
  if (lost !== undefined) return report.findings;
  checkNames(report);
  checkCalls(report);
  checkIds(report);
  checkFeatures(report);
  return report.findings;
}
