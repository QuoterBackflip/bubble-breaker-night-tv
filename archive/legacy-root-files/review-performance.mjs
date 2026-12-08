export const REVIEW_PAGE_SIZE = 20;

export function paginateReviewCandidates(candidates, requestedPage, pageSize = REVIEW_PAGE_SIZE) {
  const safeSize = Number.isInteger(pageSize) && pageSize > 0 ? pageSize : REVIEW_PAGE_SIZE;
  const pageCount = Math.max(1, Math.ceil(candidates.length / safeSize));
  const page = Math.min(Math.max(0, Number.isInteger(requestedPage) ? requestedPage : 0), pageCount - 1);
  return {
    page,
    pageCount,
    items: candidates.slice(page * safeSize, (page + 1) * safeSize),
  };
}
