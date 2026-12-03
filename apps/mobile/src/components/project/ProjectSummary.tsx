import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import type { ProjectDetails } from '@/hooks/use-project';
import { PROJECT_STATUSES } from '@/lib/projects';

/** Project details shown under the name at the top of the project screen. Tap the description to expand it. */
export function ProjectSummary({ project, failed }: { project: ProjectDetails | null; failed: boolean }) {
  const [expanded, setExpanded] = useState(false);

  if (!project) {
    return failed ? (
      <Text className="font-manrope text-sm text-text-secondary dark:text-text-secondary-dark">Could not load project details.</Text>
    ) : null;
  }

  const status = PROJECT_STATUSES.find((s) => s.status === project.status)?.label ?? project.status;
  const meta = [status, project.projectType].filter(Boolean).join(' · ');

  return (
    <View className="gap-1">
      <Text selectable className="font-manrope-semibold text-sm text-text-secondary dark:text-text-secondary-dark">
        {meta}
      </Text>
      {project.location && (
        <Text selectable numberOfLines={1} className="font-manrope text-sm text-text-secondary dark:text-text-secondary-dark">
          {project.location}
        </Text>
      )}
      {project.clientName && (
        <Text selectable numberOfLines={1} className="font-manrope text-sm text-text-secondary dark:text-text-secondary-dark">
          Client: {project.clientName}
        </Text>
      )}
      {project.description && (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          accessibilityLabel={`Description: ${project.description}. ${expanded ? 'Collapse' : 'Expand'}`}
          onPress={() => setExpanded((e) => !e)}
          className="min-h-11 justify-center active:opacity-70">
          <Text numberOfLines={expanded ? undefined : 2} className="font-manrope text-sm leading-5 text-text-primary dark:text-text-primary-dark">
            {project.description}
          </Text>
        </Pressable>
      )}
    </View>
  );
}
