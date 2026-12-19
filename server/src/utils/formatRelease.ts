import type { Release } from '@labrute/core';

export const formatRelease = (release: Release, heading = (text: string) => text) => {
  const sections: string[] = [];

  const addSection = (title: string, items: string[]) => {
    if (items.length) {
      sections.push([heading(title), ...items.map((item) => `- ${item}`)].join('\n'));
    }
  };

  addSection('Features:', release.features);
  addSection('Fixes:', release.fixes);

  return [heading(`MyBrute v${release.version}`), sections.join('\n\n')].join('\n').trimEnd();
};
