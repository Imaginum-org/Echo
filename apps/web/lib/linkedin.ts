export const linkedinRedirectUri = () =>
  process.env.LINKEDIN_REDIRECT_URI || "http://localhost:3000/api/linkedin/callback";
