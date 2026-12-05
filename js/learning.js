// 出題ロジック・習熟度集計モジュール (仕様 4.2 / 4.6 / 9章準拠)

function buildQuestionPool(kanjiList, readingFilter = "both") {
  const pool = [];
  for (const k of kanjiList) {
    if ((readingFilter === "both" || readingFilter === "on") && k.on) {
      pool.push({
        uid: `${k.id}_on`,
        kanjiId: k.id,
        index: k.index,
        kanji: k.kanji,
        readingType: "on",
        readingLabel: "音読み",
        ...k.on,
      });
    }
    if ((readingFilter === "both" || readingFilter === "kun") && k.kun) {
      pool.push({
        uid: `${k.id}_kun`,
        kanjiId: k.id,
        index: k.index,
        kanji: k.kanji,
        readingType: "kun",
        readingLabel: "訓読み",
        ...k.kun,
      });
    }
  }
  return pool;
}

function shuffleArray(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

const SPACED_REVIEW_INTERVALS_DAYS = [1, 3, 7, 14, 30];

function getDaysSinceLastPlayed(lastPlayedIso) {
  if (!lastPlayedIso) return null;
  const ts = Date.parse(lastPlayedIso);
  if (Number.isNaN(ts)) return null;
  return Math.max(0, (Date.now() - ts) / (1000 * 60 * 60 * 24));
}

function getRecommendedReviewIntervalDays(rec) {
  if (!rec || rec.attempts <= 0) return 0;
  const idx = Math.min(
    SPACED_REVIEW_INTERVALS_DAYS.length - 1,
    Math.max(0, (rec.cleared || 1) - 1)
  );
  return SPACED_REVIEW_INTERVALS_DAYS[idx];
}

function getSpacedReviewScore(rec) {
  if (!rec || rec.attempts <= 0) return -1;
  const days = getDaysSinceLastPlayed(rec.lastPlayed);
  const interval = getRecommendedReviewIntervalDays(rec);
  if (days === null) return 1;
  // 推奨間隔に対する経過比率（1.0以上で「復習どき」）
  const ratio = days / Math.max(1, interval);
  return ratio * 100 + Math.min(days, 60);
}

function isDueForSpacedReview(rec) {
  if (!rec || rec.attempts <= 0) return false;
  const days = getDaysSinceLastPlayed(rec.lastPlayed);
  if (days === null) return true;
  return days >= getRecommendedReviewIntervalDays(rec);
}

function selectQuestions({
  kanjiList,
  storage,
  mode = "new",
  count = 5,
  readingFilter = "both",
  customQuestions = null,
}) {
  if (customQuestions && customQuestions.length > 0) {
    return customQuestions.slice(0, count);
  }

  const allPool = buildQuestionPool(kanjiList, readingFilter);
  if (allPool.length === 0) return [];

  if (mode === "new") {
    // 未学習 (attempts === 0) → 学習回数が少ない順
    const unlearned = allPool.filter((q) => {
      const rec = storage.getReadingRecord(q.kanjiId, q.readingType);
      return rec.attempts === 0;
    });
    const learning = allPool.filter((q) => {
      const rec = storage.getReadingRecord(q.kanjiId, q.readingType);
      return rec.attempts > 0 && rec.mastery < 2;
    });
    const others = allPool.filter((q) => {
      const rec = storage.getReadingRecord(q.kanjiId, q.readingType);
      return rec.mastery >= 2;
    });

    const combined = [
      ...shuffleArray(unlearned),
      ...shuffleArray(learning),
      ...shuffleArray(others),
    ];
    return combined.slice(0, count);
  }

  if (mode === "spaced") {
    // ひさしぶり復習: lastPlayed から時間が経っている学習済み問題を優先出題
    const learned = [];
    const unlearned = [];
    for (const q of shuffleArray(allPool)) {
      const rec = storage.getReadingRecord(q.kanjiId, q.readingType);
      if (rec.attempts > 0) {
        learned.push({
          q,
          score: getSpacedReviewScore(rec),
          days: getDaysSinceLastPlayed(rec.lastPlayed) || 0,
        });
      } else {
        unlearned.push(q);
      }
    }
    learned.sort((a, b) => b.score - a.score);
    const combined = [...learned.map((item) => item.q), ...unlearned];
    return combined.slice(0, count);
  }

  if (mode === "review") {
    // ミスが多い問題・習熟度が低い学習中問題・最後に解いてから日が経った問題を優先
    const scored = shuffleArray(allPool).map((q) => {
      const rec = storage.getReadingRecord(q.kanjiId, q.readingType);
      let priority = 0;
      if (rec.attempts > 0 && rec.misses > 0) priority += 50 + rec.misses * 10;
      if (rec.mastery === 1) priority += 30;
      if (rec.attempts === 0) priority += 10;
      if (rec.attempts > 0) {
        const days = getDaysSinceLastPlayed(rec.lastPlayed) || 0;
        priority += Math.min(40, Math.floor(days * 4));
      }
      return { q, priority };
    });
    scored.sort((a, b) => b.priority - a.priority);
    return scored.slice(0, count).map((item) => item.q);
  }

  // random
  return shuffleArray(allPool).slice(0, count);
}

const MASTERY_RANKS = [
  { rank: 0, key: "none", icon: "・", label: "未学習", shortLabel: "未学習" },
  { rank: 1, key: "sprout", icon: "🌱", label: "めばえ", shortLabel: "🌱めばえ" },
  { rank: 2, key: "bronze", icon: "🥉", label: "どう", shortLabel: "🥉どう" },
  { rank: 3, key: "silver", icon: "🥈", label: "ぎん", shortLabel: "🥈ぎん" },
  { rank: 4, key: "gold", icon: "🥇", label: "きん", shortLabel: "🥇きん" },
  { rank: 5, key: "rainbow", icon: "👑", label: "にじ", shortLabel: "👑にじ" },
];

function getRankMeta(rank) {
  const idx = Math.max(0, Math.min(MASTERY_RANKS.length - 1, Number(rank) || 0));
  return MASTERY_RANKS[idx];
}

function getReadingRank(rec) {
  if (!rec || rec.attempts <= 0) return 0;
  const studyDays = Array.isArray(rec.studyDates)
    ? rec.studyDates.length
    : rec.lastPlayed
    ? 1
    : 0;
  const cleared = rec.cleared || 0;
  const noHint = rec.noHintClears || 0;

  if (studyDays >= 5 || (noHint >= 2 && studyDays >= 3)) return 5; // にじ
  if (studyDays >= 3 || (noHint >= 1 && cleared >= 3)) return 4; // きん
  if (studyDays >= 2 || cleared >= 3) return 3; // ぎん
  if (rec.mastery >= 2) return 2; // どう
  return 1; // めばえ
}

function getNextRankHint(rec) {
  const rank = getReadingRank(rec);
  const studyDays = Array.isArray(rec && rec.studyDates) ? rec.studyDates.length : rec && rec.lastPlayed ? 1 : 0;
  const cleared = (rec && rec.cleared) || 0;
  const noHint = (rec && rec.noHintClears) || 0;

  if (rank === 0) return "まずは1回タイピングしてみよう！";
  if (rank === 1) return "つぎ(🥉どう): もう1回クリア、またはノーミスで達成";
  if (rank === 2) return `つぎ(🥈ぎん): 別の日にあと${Math.max(1, 2 - studyDays)}日練習（または合計3回クリア）`;
  if (rank === 3) {
    return `つぎ(🥇きん): 別の日にあと${Math.max(1, 3 - studyDays)}日練習（またはノーヒント1回＋計3回）`;
  }
  if (rank === 4) {
    return `つぎ(👑にじ): 別の日にあと${Math.max(1, 5 - studyDays)}日練習（またはノーヒントあと${Math.max(1, 2 - noHint)}回＋3日）`;
  }
  return `最高ランク達成！（${studyDays}日学習・計${cleared}回クリア）`;
}

function getKanjiMasteryStatus(kanjiItem, storage) {
  const hasOn = Boolean(kanjiItem.on);
  const hasKun = Boolean(kanjiItem.kun);

  const onRec = hasOn ? storage.getReadingRecord(kanjiItem.id, "on") : null;
  const kunRec = hasKun ? storage.getReadingRecord(kanjiItem.id, "kun") : null;

  const onMastery = onRec ? onRec.mastery : null;
  const kunMastery = kunRec ? kunRec.mastery : null;
  const onRank = onRec ? getReadingRank(onRec) : null;
  const kunRank = kunRec ? getReadingRank(kunRec) : null;

  const activeRecords = [onRec, kunRec].filter(Boolean);
  const activeRanks = [onRank, kunRank].filter((r) => r !== null);
  const overallRank = activeRanks.length > 0 ? Math.min(...activeRanks) : 0;

  const totalAttempts = activeRecords.reduce((s, r) => s + r.attempts, 0);
  const totalMisses = activeRecords.reduce((s, r) => s + r.misses, 0);
  const totalCorrect = activeRecords.reduce((s, r) => s + r.correctKeys, 0);
  const allMastered =
    activeRecords.length > 0 && activeRecords.every((r) => r.mastery >= 2);
  const anyStarted = activeRecords.some((r) => r.attempts > 0);

  let overallStatus = "unlearned"; // unlearned | learning | mastered
  if (allMastered) {
    overallStatus = "mastered";
  } else if (anyStarted) {
    overallStatus = "learning";
  }

  const accuracy =
    totalCorrect + totalMisses > 0
      ? Math.round((totalCorrect / (totalCorrect + totalMisses)) * 100)
      : null;

  const isWeak =
    anyStarted &&
    ((totalMisses >= 3 && !allMastered) || (accuracy !== null && accuracy < 85));

  return {
    onMastery,
    kunMastery,
    onRank,
    kunRank,
    overallRank,
    overallStatus,
    isWeak,
    totalAttempts,
    totalMisses,
    accuracy,
    onRec,
    kunRec,
  };
}

function getGlobalLearningSummary(kanjiList, storage) {
  let masteredKanjiCount = 0;
  let learningKanjiCount = 0;
  let weakKanjiCount = 0;
  let dueReviewCount = 0;
  let mostOverdueKanji = null;
  let maxOverdueScore = -1;
  const rankCounts = { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };

  for (const k of kanjiList) {
    const st = getKanjiMasteryStatus(k, storage);
    if (st.overallStatus === "mastered") masteredKanjiCount += 1;
    else if (st.overallStatus === "learning") learningKanjiCount += 1;
    if (st.isWeak) weakKanjiCount += 1;
    rankCounts[st.overallRank] = (rankCounts[st.overallRank] || 0) + 1;

    for (const rec of [st.onRec, st.kunRec]) {
      if (!rec) continue;
      if (isDueForSpacedReview(rec)) {
        dueReviewCount += 1;
      }
      const sc = getSpacedReviewScore(rec);
      if (sc > maxOverdueScore) {
        maxOverdueScore = sc;
        mostOverdueKanji = k.kanji;
      }
    }
  }

  return {
    totalKanji: kanjiList.length,
    masteredKanjiCount,
    learningKanjiCount,
    unlearnedKanjiCount: kanjiList.length - masteredKanjiCount - learningKanjiCount,
    weakKanjiCount,
    dueReviewCount,
    mostOverdueKanji,
    rankCounts,
    goldOrAboveCount: (rankCounts[4] || 0) + (rankCounts[5] || 0),
  };
}
