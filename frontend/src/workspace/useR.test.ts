import { describe, expect, test } from "vitest";

import { packagesIn } from "./useR";

describe("packagesIn: which R packages to fetch before running", () => {
  test("library, require, requireNamespace and pkg::function", () => {
    const code = `library(glue)
require("ggplot2")
if (requireNamespace('dplyr', quietly = TRUE)) {}
x <- openintro::email50
y <- data.table:::something`;
    expect(packagesIn(code)).toEqual(["glue", "ggplot2", "dplyr", "openintro", "data.table"]);
  });

  test("built-in packages and comments are skipped", () => {
    expect(packagesIn("library(stats)\nutils::head(x)\n# library(ggplot2)\nmean(x) # dplyr::filter")).toEqual([]);
  });

  test("no packages in plain code", () => {
    expect(packagesIn("collatz <- function(n) {\n  while (n != 1) n <- if (n %% 2 == 0) n / 2 else 3 * n + 1\n}")).toEqual([]);
  });
});
