/**
 * Deletes rotated or revoked session rows older than `olderThanDays`.
 * A live session (no rotated_at and no revoked_at) is never deleted.
 */
export async function deleteExpiredAuthSessions(
  prisma: {
    authSession: {
      deleteMany: (args: {
        where: {
          OR: Array<{ revokedAt: { lt: Date } } | { rotatedAt: { lt: Date } }>;
        };
      }) => Promise<{ count: number }>;
    };
  },
  olderThanDays = 7,
  now: Date = new Date(),
): Promise<number> {
  const cutoff = new Date(now.getTime() - olderThanDays * 24 * 60 * 60 * 1000);
  const result = await prisma.authSession.deleteMany({
    where: {
      OR: [{ revokedAt: { lt: cutoff } }, { rotatedAt: { lt: cutoff } }],
    },
  });
  return result.count;
}
