/** The data or a page is wrong, and nothing was written. `problems` is what to show the person who can fix it. */
export class DataError extends Error {
  constructor(problems) {
    super(problems.join("\n"));
    this.name = "DataError";
    this.problems = problems;
  }
}
