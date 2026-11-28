// Turn a panel action into the answers an agent reads. Pure JavaScript with no imports
// from Herdr, so the herdr-huddle CLI and the mod share one implementation.
// Author: Jota Furtado. MIT license.

/**
 * @typedef {object} QuestionOption
 * @property {string} label
 * @property {string} [description]
 */

/**
 * One question of a quick card or of Claude Code's AskUserQuestion.
 * An empty options list is a free-text question.
 * @typedef {object} Question
 * @property {string} question
 * @property {string} [header]
 * @property {boolean} [multiSelect]
 * @property {QuestionOption[]} options
 */

/** @param {unknown} value @returns {value is Record<string, unknown>} */
const isObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);

/** @param {unknown} value @returns {value is string} */
const isString = (value) => typeof value === "string";

/**
 * The trimmed string at key in value, or an empty string.
 * @param {unknown} value @param {string} key
 * @returns {string}
 */
const textAt = (value, key) => (isObject(value) && isString(value[key]) ? value[key].trim() : "");

/**
 * An answer with the user's comment after it, or the comment alone when no option was chosen.
 * @param {string} answer @param {string} comment
 * @returns {string}
 */
export const withComment = (answer, comment) => (answer && comment ? answer + ". Comment: " + comment : answer || comment);

/**
 * Build the question-to-answer map from the action a quick card or AskUserQuestion surface sent.
 * context and dataModel hold the user's picks; comments holds the panel's comment boxes, keyed
 * by picker id (q<i>-choice). A question nobody answered has no key.
 * @param {Question[]} questions
 * @param {string} actionName
 * @param {Record<string, unknown>} context
 * @param {unknown} [dataModel]
 * @param {Record<string, string>} [comments]
 * @returns {Record<string, string>}
 */
export function answersFrom(questions, actionName, context, dataModel, comments = {}) {
  /** @type {Record<string, string>} */
  const out = {};
  const list = Array.isArray(context.answers) ? context.answers : isObject(dataModel) && Array.isArray(dataModel.answers) ? dataModel.answers : [];
  if (actionName === "choose") {
    const i = typeof context.question === "number" ? context.question : 0;
    const q = questions[i];
    // Text typed in the quick question's field before the click is a comment on the option.
    if (q && isString(context.label)) out[q.question] = withComment(context.label, textAt(list[i], "other"));
    return out;
  }
  questions.forEach((q, i) => {
    const a = list[i];
    const selected = isObject(a) && Array.isArray(a.selected) ? a.selected.filter(isString) : [];
    const other = textAt(a, "other");
    const comment = (comments["q" + i + "-choice"] ?? "").trim();
    // Return answers in option order, regardless of click order, to match the native picker.
    /** @param {string} label */
    const rank = (label) => { const at = q.options.findIndex((o) => o.label === label); return at < 0 ? q.options.length : at; };
    selected.sort((x, y) => rank(x) - rank(y));
    // The quick question's Send button sends the field as the answer itself.
    const answer = !selected.length && other ? other : withComment(selected.join(", "), comment);
    if (answer) out[q.question] = answer;
  });
  return out;
}
