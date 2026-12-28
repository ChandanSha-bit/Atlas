export const getApiErrorMessage = (error: unknown, fallback: string): string => {
  const candidate = error as {
    message?: string;
    response?: { data?: { message?: string } };
  };
  return candidate?.response?.data?.message || fallback;
};
