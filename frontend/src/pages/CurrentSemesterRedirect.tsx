import { useQuery } from "@tanstack/react-query";
import { Navigate } from "react-router";

import { api } from "../api";
import { ErrorState, Loading } from "../components/States";

export function CurrentSemesterRedirect() {
  const { data, error, isPending } = useQuery({
    queryKey: ["semester", "current"],
    queryFn: api.currentSemester,
  });

  if (isPending) return <Loading />;
  if (error) return <ErrorState error={error} />;
  return <Navigate to={`/s/${data.slug}${window.location.search}`} replace />;
}
