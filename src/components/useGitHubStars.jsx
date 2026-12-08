import { useEffect, useState } from 'react';

export const useGitHubStars = (enabled = true) => {
  const [stars, setStars] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!enabled) return undefined;
    const fetchStars = async () => {
      try {
        const response = await fetch('https://api.github.com/repos/poiroe/QiyeNavi');
        if (!response.ok) {
          throw new Error('Failed to fetch GitHub stars');
        }
        const data = await response.json();
        setStars(data.stargazers_count);
      } catch (err) {
        setError(err.message);
      } finally {
        setLoading(false);
      }
    };

    fetchStars();
    return undefined;
  }, [enabled]);

  return { stars, loading, error };
};
