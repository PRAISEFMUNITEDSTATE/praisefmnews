import { Fragment } from "react";
import { extractHighlightTerms } from "../utils/formatters.ts";

interface HighlightTextProps {
  text: string;
  query: string;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function HighlightText({ text, query }: HighlightTextProps) {
  const terms = extractHighlightTerms(query);
  if (terms.length === 0) {
    return <>{text}</>;
  }

  const pattern = terms
    .sort((a, b) => b.length - a.length)
    .map(escapeRegExp)
    .join("|");

  if (!pattern) {
    return <>{text}</>;
  }

  const regex = new RegExp(`(${pattern})`, "gi");
  const parts = text.split(regex);

  return (
    <>
      {parts.map((part, index) => {
        const isMatch = terms.some(
          (term) => part.toLowerCase() === term.toLowerCase()
        );
        return isMatch ? (
          <mark
            key={index}
            className="rounded-xs bg-[#C8102E]/15 px-0.5 font-semibold text-[#1B2038]"
          >
            {part}
          </mark>
        ) : (
          <Fragment key={index}>{part}</Fragment>
        );
      })}
    </>
  );
}
