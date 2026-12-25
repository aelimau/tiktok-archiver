import { useEffect, useState } from "react";
import { requestJson } from "./api";

export const loadProviders = (kind) =>
  requestJson(`/api/providers?kind=${kind}`, {}, "Failed to load download providers").then(
    (data) => data.providers || [],
  );

export const useProviderOptions = () => {
  const [options, setOptions] = useState({ video: [], photo: [] });
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    Promise.all([loadProviders("video"), loadProviders("photo")])
      .then(([video, photo]) => {
        if (active) setOptions({ video, photo });
      })
      .catch((err) => {
        if (active) setError(err.message);
      });
    return () => {
      active = false;
    };
  }, []);

  return { options, error };
};
