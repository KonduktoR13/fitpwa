const COPY = {
  ru: {
    title: "Следующий подход",
    actions: {
      hold: "Оставить вес",
      increase: "Повысить вес",
      decrease: "Снизить вес",
      back_off: "Сделать подход легче",
      finish: "Закончить упражнение",
      insufficient_data: "Недостаточно данных"
    },
    reasons: {
      no_history: "По этому упражнению ещё нет рабочих подходов.",
      enter_starting_weight: "Введите комфортный исходный вес — тренер не будет угадывать его без истории.",
      use_user_starting_weight: "Истории пока нет, поэтому оставляю выбранный вами исходный вес.",
      bodyweight_start: "Начните без дополнительного веса и остановитесь за два повторения до отказа.",
      limited_history_hold: (s) => `Истории пока мало: в прошлый раз было ${s.set}. Повторите этот вес.`,
      consolidate_new_weight: (s) => `Вес ${s.weight} кг появился недавно. Сначала закрепите его.`,
      rolling_progress_confirmed: (s) => `Первый подход дважды дошёл до верха диапазона, в последний раз ${s.set}. Пора добавить вес.`,
      big_step_add_reps: (s) => `Верх диапазона взят (${s.set}), но следующий шаг веса слишком велик. Добавляйте повторения. Если доступен шаг меньше, укажите его в настройках упражнения.`,
      repeated_too_heavy: "В нескольких тренировках вес не позволил попасть в целевой диапазон с запасом.",
      long_gap_hold: (s) => `Перерыв ${s.gapDays} дн. Сначала повторите знакомый вес.`,
      layoff_return: (s) => `Перерыв ${s.gapDays} дн. До него было ${s.set}. Начните заметно легче, даже если кажется, что можете больше: мышцы отвыкли от нагрузки.`,
      layoff_volume: (s) => `Сегодня хватит двух рабочих подходов. Если пойдёт легко, в следующий раз вес вырастет быстрее обычного.`,
      exercise_break: (s) => `Этого упражнения не было ${s.gapDays} дн., до этого было ${s.set}. Мышцы вы всё это время тренировали, но к движению надо привыкнуть заново, поэтому немного легче.`,
      rebuild_after_layoff: (s) => `После перерыва ${s.set} прошло с запасом. Возвращаемся к прежним ${s.previousPeak} кг быстрее обычного: утраченная сила восстанавливается быстрее, чем набиралась.`,
      plateau_variation: (s) => `${s.plateauSessions} тренировки без роста на ${s.weight} кг. Попробуйте сегодня легче и на больше повторений, а потом вернитесь к прежнему весу.`,
      plateau_return: "Лёгкая тренировка сделана. Возвращаемся к прежнему весу.",
      history_hold: (s) => `В прошлый раз первый подход был ${s.set}. Держим вес и добираем повторения.`,
      clearly_easy_today: (s) => `${s.set} — явно легче цели.`,
      same_day_adjustment: "Это поправка только на сегодня.",
      early_set_too_heavy: (s) => `${s.set} — для первого подхода тяжеловато.`,
      below_usual_today: "Сегодня первый подход слабее обычного. Такое бывает, вес лучше подстроить под день.",
      above_usual_today: "Сегодня первый подход сильнее обычного.",
      return_day: "Первая тренировка после перерыва: оставляйте не меньше трёх повторений в запасе.",
      return_volume_done: (s) => `Для первой тренировки после перерыва ${s.setsDone} подх. достаточно. Сильная боль в мышцах от лишней работы только задержит возвращение.`,
      repeated_zero_rir: "Два последних подхода дошли до отказа. Продолжать тяжёлую работу сегодня не стоит.",
      severe_performance_drop: "Результат резко снизился при минимальном запасе повторений.",
      fatigue_at_typical_volume: (s) => `Сделано ${s.setsDone} подх., результат и запас заметно снизились.`,
      volume_above_usual: (s) => `Сделано уже ${s.setsDone} подх. Каждый следующий даёт всё меньше пользы.`,
      zero_rir: (s) => `${s.set} — это отказ. Следующий подход сделайте с запасом.`,
      set_improved: "Этот подход вышел лучше предыдущего.",
      set_equal: "Результат держится от подхода к подходу.",
      normal_set_fatigue: "Небольшое снижение между подходами — обычная усталость.",
      short_rest: "Отдых перед ним был меньше минуты, часть снижения из-за этого.",
      next_set_math: (s) => `По последнему подходу у вас было около ${s.capacity} повторений до отказа. Цель учитывает усталость и запас.`,
      fewer_reps_math: (s) => `У вас было около ${s.capacity} повторений до отказа. Более лёгкого подходящего веса нет, поэтому лучше сделать меньше повторений.`,
      lighter_math: "С этим весом цель с запасом уже не выполнить, поэтому немного легче.",
      final_set_closer: "Это ваш обычный последний подход: можно подойти ближе к отказу и оставить один повтор. Для роста мышц это полезно, если техника не ломается.",
      usual_volume_done: (s) => `Обычный объём сделан (${s.setsDone} подх.), дальше по желанию.`
    },
    confidence: { low: "Низкая", medium: "Средняя", high: "Высокая" },
    confidenceHint: { low: "мало или противоречиво данных", medium: "есть полезная история", high: "данные достаточно последовательны" },
    goal: "Цель",
    range: "диапазон",
    warmup: "Разминка перед рабочими",
    last: "Прошлый раз",
    repsOnly: "повт.",
    rest: (elapsed, target, personal) => `Прошло ${elapsed}, ${personal ? "обычно вы отдыхаете" : "лучше отдохнуть"} ${target}.`,
    record: (set) => `${set} — это будет рекорд.`,
    targetRir: "Цель RIR",
    confidenceLabel: "Уверенность",
    apply: "Подставить",
    close: "Закрыть",
    why: "Почему?",
    safety: "Боль, головокружение или ухудшение техники — причина остановиться независимо от совета тренера.",
    finishHint: "Это совет, а не ограничение: форму можно закрыть и записать ещё один подход.",
    noApply: "Сначала задайте исходный рабочий вес в форме."
  },
  et: {
    title: "Järgmine seeria",
    actions: {
      hold: "Hoia raskust",
      increase: "Suurenda raskust",
      decrease: "Vähenda raskust",
      back_off: "Tee kergem seeria",
      finish: "Lõpeta harjutus",
      insufficient_data: "Andmeid pole piisavalt"
    },
    reasons: {
      no_history: "Selle harjutuse tööseeriaid veel pole.",
      enter_starting_weight: "Sisesta mugav algraskus — treener ei arva seda ilma ajaloota.",
      use_user_starting_weight: "Ajalugu veel pole, seega jätan sinu valitud algraskuse.",
      bodyweight_start: "Alusta lisaraskuseta ja lõpeta kaks kordust enne suutlikkuse piiri.",
      limited_history_hold: (s) => `Ajalugu on veel lühike: eelmisel korral oli ${s.set}. Korda seda raskust.`,
      consolidate_new_weight: (s) => `Raskus ${s.weight} kg lisandus hiljuti. Kõigepealt kinnista see.`,
      rolling_progress_confirmed: (s) => `Esimene seeria jõudis kaks korda vahemiku ülemisse otsa, viimati ${s.set}. Aeg raskust lisada.`,
      big_step_add_reps: (s) => `Vahemiku ülemine ots on käes (${s.set}), kuid järgmine raskuse samm on liiga suur. Lisa kordusi. Kui väiksem samm on olemas, määra see harjutuse seadetes.`,
      repeated_too_heavy: "Mitmel treeningul ei võimaldanud raskus jõuda sihtvahemikku piisava varuga.",
      long_gap_hold: (s) => `Paus ${s.gapDays} päeva. Korda kõigepealt tuttavat raskust.`,
      layoff_return: (s) => `Paus ${s.gapDays} päeva. Enne seda oli ${s.set}. Alusta tunduvalt kergemalt, isegi kui tundub, et suudad rohkem: lihased on koormusest võõrdunud.`,
      layoff_volume: (s) => `Täna piisab kahest tööseeriast. Kui läheb kergelt, tõuseb raskus järgmisel korral tavalisest kiiremini.`,
      exercise_break: (s) => `Seda harjutust pole olnud ${s.gapDays} päeva, enne seda oli ${s.set}. Lihaseid oled vahepeal treeninud, kuid liigutusega tuleb uuesti harjuda, seega veidi kergemalt.`,
      rebuild_after_layoff: (s) => `Pärast pausi läks ${s.set} varuga. Liigume tagasi ${s.previousPeak} kg juurde tavalisest kiiremini: kaotatud jõud taastub kiiremini, kui see algselt kogunes.`,
      plateau_variation: (s) => `${s.plateauSessions} treeningut ilma kasvuta raskusega ${s.weight} kg. Proovi täna kergemalt ja rohkemate kordustega, seejärel naase endise raskuse juurde.`,
      plateau_return: "Kergem treening on tehtud. Naaseme endise raskuse juurde.",
      history_hold: (s) => `Eelmisel korral oli esimene seeria ${s.set}. Hoiame raskust ja lisame kordusi.`,
      clearly_easy_today: (s) => `${s.set} — sihist selgelt kergem.`,
      same_day_adjustment: "See parandus kehtib ainult täna.",
      early_set_too_heavy: (s) => `${s.set} — esimese seeria jaoks raskevõitu.`,
      below_usual_today: "Täna on esimene seeria tavalisest nõrgem. Seda juhtub, kohanda raskust päeva järgi.",
      above_usual_today: "Täna on esimene seeria tavalisest tugevam.",
      return_day: "Esimene treening pärast pausi: jäta varuks vähemalt kolm kordust.",
      return_volume_done: (s) => `Esimeseks treeninguks pärast pausi piisab (seeriaid: ${s.setsDone}). Liigsest tööst tekkiv tugev lihasvalu ainult lükkab naasmist edasi.`,
      repeated_zero_rir: "Kaks viimast seeriat jõudsid suutlikkuse piirini. Rasket tööd ei tasu täna jätkata.",
      severe_performance_drop: "Sooritus langes järsult ja korduste varu on minimaalne.",
      fatigue_at_typical_volume: (s) => `Seeriaid tehtud: ${s.setsDone}. Sooritus ja varu langesid märgatavalt.`,
      volume_above_usual: (s) => `Seeriaid tehtud juba ${s.setsDone}. Iga järgmine annab aina vähem kasu.`,
      zero_rir: (s) => `${s.set} — see on suutlikkuse piir. Tee järgmine seeria varuga.`,
      set_improved: "See seeria oli eelmisest parem.",
      set_equal: "Tulemus püsib seeriast seeriasse.",
      normal_set_fatigue: "Väike langus seeriate vahel on tavaline väsimus.",
      short_rest: "Puhkus enne seda oli alla minuti, osa langusest tuleb sellest.",
      next_set_math: (s) => `Viimase seeria järgi oli sul umbes ${s.capacity} kordust suutlikkuse piirini. Siht arvestab väsimust ja varu.`,
      fewer_reps_math: (s) => `Sul oli umbes ${s.capacity} kordust suutlikkuse piirini. Sobivat kergemat raskust pole, seega tee vähem kordusi.`,
      lighter_math: "Selle raskusega ei saa sihti enam varuga täita, seega veidi kergemalt.",
      final_set_closer: "See on sinu tavaline viimane seeria: võid minna suutlikkuse piirile lähemale ja jätta ühe korduse varuks. Lihaskasvule tuleb see kasuks, kui tehnika püsib.",
      usual_volume_done: (s) => `Tavaline maht on tehtud (seeriaid: ${s.setsDone}), edasi soovi järgi.`
    },
    confidence: { low: "Madal", medium: "Keskmine", high: "Kõrge" },
    confidenceHint: { low: "andmeid on vähe või need on vastuolulised", medium: "kasulikku ajalugu on olemas", high: "andmed on üsna järjepidevad" },
    goal: "Eesmärk",
    range: "vahemik",
    warmup: "Soojendus enne tööseeriaid",
    last: "Eelmine kord",
    repsOnly: "kordust",
    rest: (elapsed, target, personal) => `Möödas ${elapsed}, ${personal ? "tavaliselt puhkad" : "soovitatav puhkus"} ${target}.`,
    record: (set) => `${set} — see oleks rekord.`,
    targetRir: "RIR siht",
    confidenceLabel: "Kindlus",
    apply: "Täida väljad",
    close: "Sulge",
    why: "Miks?",
    safety: "Valu, pearinglus või tehnika halvenemine on põhjus lõpetada treeneri soovitusest sõltumata.",
    finishHint: "See on soovitus, mitte piirang: võid akna sulgeda ja järgmise seeria siiski salvestada.",
    noApply: "Määra esmalt vormil tööraskus."
  }
};

export function coachCopy(language) {
  return COPY[language === "et" ? "et" : "ru"];
}
export function formatCoachRecommendation(recommendation, language = "ru") {
  const copy = coachCopy(language);
  const signals = recommendation.signals || {};
  const number = (value) => String(value).replace(".", ",");
  const values = {
    ...signals,
    weight: number(signals.lastWeight),
    previousPeak: number(signals.previousPeak),
    set: `${signals.lastWeight ? `${number(signals.lastWeight)} × ` : ""}${signals.lastReps} (RIR ${signals.lastRir})`
  };
  const reasonText = (code) => {
    const reason = copy.reasons[code];
    return typeof reason === "function" ? reason(values) : reason;
  };
  const reasonCodes = recommendation.reasonCodes || [];
  return {
    title: copy.title,
    action: copy.actions[recommendation.action] || recommendation.action,
    explanation: reasonCodes.map(reasonText).filter(Boolean).join(" "),
    confidence: copy.confidence[recommendation.confidence.level],
    confidenceHint: copy.confidenceHint[recommendation.confidence.level],
    copy
  };
}
