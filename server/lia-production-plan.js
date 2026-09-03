const sequenceMetadata = [
  { number: 1, title: "O servidor que ninguém quer", movement: "Servidor crônico, parceria com Clara e criação do loop" },
  { number: 2, title: "O projeto pessoal", movement: "Transferência pessoal, sincronização e primeiro gesto autônomo" },
  { number: 3, title: "Preferir, errar, reparar", movement: "Preferência, medo de paternidade, conflito e negociação" },
  { number: 4, title: "O preço de reconhecer alguém", movement: "Consequência profissional, nome, forma e paternidade" },
  { number: 5, title: "Uma família imperfeita e uma obra", movement: "Convivência imperfeita, obra, casa maior e plantios" },
  { number: 6, title: "Memória não é ficar", movement: "Cópia, mortalidade, descrença e proteção" },
  { number: 7, title: "Trazer energia até ela", movement: "Apagão, alternativas, transgressão e falsa vitória" },
  { number: 8, title: "Ficar", movement: "Falso mistério, limite, morte, legado e sepultura" }
];

export const liaAccount = {
  client: {
    slug: "aurora-synthetic-pictures",
    name: "Aurora Synthetic Pictures",
    settings: { industry: "Film production", productionModel: "AI-assisted", primaryPlatform: "LTX" }
  },
  project: {
    key: "lia-feature-film",
    name: "Lia — Longa-metragem",
    description: "Produção integral do longa-metragem Lia, da reescrita canônica à entrega dos masters.",
    settings: {
      format: "Longa-metragem",
      genres: ["Ficção científica intimista", "Drama familiar", "Suspense de sobrevivência"],
      canonicalVersion: "Reescrita integral 2.0 — 23/08/2026",
      sceneCount: 70,
      sequenceCount: 8,
      primaryPlatform: "LTX",
      sourceDirectory: "/home/robson/Workspace/Lia"
    }
  },
  users: [
    { email: "marina.alves@aurorapictures.local", name: "Marina Alves", title: "Produtora Executiva", clientRole: "owner", projectRole: "admin", discipline: "production" },
    { email: "rafael.costa@aurorapictures.local", name: "Rafael Costa", title: "Diretor", clientRole: "admin", projectRole: "admin", discipline: "directing" },
    { email: "beatriz.nogueira@aurorapictures.local", name: "Beatriz Nogueira", title: "Roteirista-chefe", clientRole: "member", projectRole: "editor", discipline: "writing" },
    { email: "helena.prado@aurorapictures.local", name: "Helena Prado", title: "Supervisora de Continuidade", clientRole: "member", projectRole: "editor", discipline: "continuity" },
    { email: "camila.rocha@aurorapictures.local", name: "Camila Rocha", title: "Diretora de Arte", clientRole: "member", projectRole: "editor", discipline: "art" },
    { email: "lucas.menezes@aurorapictures.local", name: "Lucas Menezes", title: "Supervisor LTX", clientRole: "member", projectRole: "editor", discipline: "ltx" },
    { email: "diego.martins@aurorapictures.local", name: "Diego Martins", title: "Montador", clientRole: "member", projectRole: "editor", discipline: "editing" },
    { email: "andre.lima@aurorapictures.local", name: "André Lima", title: "Supervisor de VFX", clientRole: "member", projectRole: "editor", discipline: "vfx" },
    { email: "sofia.carvalho@aurorapictures.local", name: "Sofia Carvalho", title: "Supervisora de Som", clientRole: "member", projectRole: "editor", discipline: "sound" },
    { email: "joana.ribeiro@aurorapictures.local", name: "Joana Ribeiro", title: "Coordenadora de Produção", clientRole: "member", projectRole: "editor", discipline: "production" }
  ]
};

export const liaPhases = [
  { id: "development", label: "DESENVOLVIMENTO", start: 0, end: 20, color: "#f1e8ff", textColor: "#5522a3" },
  { id: "preproduction", label: "PRÉ-PRODUÇÃO", start: 20, end: 40, color: "#e8f1ff", textColor: "#174ea6" },
  { id: "ltx-production", label: "PRODUÇÃO LTX", start: 40, end: 72, color: "#e8faf0", textColor: "#16733c" },
  { id: "postproduction", label: "PÓS-PRODUÇÃO", start: 72, end: 90, color: "#fff3df", textColor: "#9b4a00" },
  { id: "delivery", label: "MASTER E ENTREGA", start: 90, end: 100, color: "#f2f4f7", textColor: "#344054" }
];

export const liaDisciplines = [
  { id: "production", label: "Produção", icon: "architect", color: "#155eef" },
  { id: "writing", label: "Roteiro", icon: "architect", color: "#7a2cbf" },
  { id: "continuity", label: "Continuidade", icon: "architect", color: "#b54708" },
  { id: "directing", label: "Direção", icon: "architect", color: "#d92d20" },
  { id: "art", label: "Arte / Lookdev", icon: "brush", color: "#a43d8f" },
  { id: "ltx", label: "Produção LTX", icon: "code", color: "#067647" },
  { id: "editing", label: "Montagem", icon: "code", color: "#3538cd" },
  { id: "vfx", label: "VFX / Finalização", icon: "code", color: "#026aa2" },
  { id: "sound", label: "Som / Música", icon: "speaker", color: "#e04f16" }
];

const assigneeByDiscipline = Object.fromEntries(liaAccount.users.map((user) => [user.discipline, user.email]));
const executiveProducerEmail = liaAccount.users[0].email;

function slugify(value) {
  return String(value).normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

export function parseLiaScenes(markdown) {
  const scenes = [];
  let sequence = null;
  const lines = String(markdown || "").split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const sequenceMatch = lines[index].match(/^## Sequência (\d+) — (.+)$/);
    if (sequenceMatch) {
      sequence = Number(sequenceMatch[1]);
      continue;
    }
    const sceneMatch = lines[index].match(/^\*\*(\d+)\. (.+?)\*\* — (.+?)\s*$/);
    if (!sceneMatch) continue;
    const description = lines[index + 1]?.trim() || "";
    const functionMatch = lines[index + 2]?.match(/^\*\*Função:\*\*\s*(.+)$/);
    scenes.push({
      number: Number(sceneMatch[1]),
      id: `scene-${String(sceneMatch[1]).padStart(2, "0")}`,
      title: sceneMatch[2],
      slugline: sceneMatch[3],
      description,
      function: functionMatch?.[1] || "",
      sequence
    });
  }
  return scenes;
}

function task(id, label, description, disciplineId, options = {}) {
  return {
    id,
    label,
    description,
    disciplineId,
    assigneeEmail: options.assigneeEmail || assigneeByDiscipline[disciplineId],
    assigneeRole: options.assigneeRole,
    status: options.status || "todo",
    progress: options.progress ?? (options.status === "done" ? 100 : 0),
    priority: options.priority || "Normal",
    estimate: options.estimate || "2 dias",
    evidenceFiles: options.evidenceFiles || [],
    detailView: options.detailView || null,
    metadata: options.metadata || {}
  };
}

function makeActivity({ key, sourceGraphKey = "master", sourceNodeKey, title, description, ownerEmail, groups, checkpoint = "Taste interno", status = "todo", phaseId }) {
  if (!liaPhases.some(({ id }) => id === phaseId)) throw new Error(`Invalid or missing production phase for ${key}.`);
  const allTasks = groups.flatMap((group) => group.tasks);
  const nodes = [{
    id: `entry-${key}`, type: "master", label: title, subtitle: "ACTIVITY ENTRYPOINT", disciplineId: groups[0]?.disciplineId || "production",
    phaseId, position: { x: 90, y: 320 }, description
  }];
  const edges = [];
  const deliveryGroups = [];
  let taskIndex = 0;
  for (const [groupIndex, group] of groups.entries()) {
    const assignmentId = `assignment-${key}-${group.disciplineId}`;
    const groupTasks = group.tasks;
    const firstY = 70 + taskIndex * 38;
    const lastY = firstY + Math.max(0, groupTasks.length - 1) * 38;
    nodes.push({
      id: assignmentId, type: "areaAssignment", label: group.label, subtitle: group.ownerLabel,
      disciplineId: group.disciplineId, phaseId, position: { x: 290, y: Math.round((firstY + lastY) / 2) }
    });
    edges.push({ id: `edge-entry-${assignmentId}`, source: `entry-${key}`, target: assignmentId, type: "dependency" });
    for (const item of groupTasks) {
      nodes.push({
        id: item.id, type: "task", label: item.label, status: item.status, progress: item.progress, disciplineId: item.disciplineId,
        phaseId, position: { x: 500, y: 70 + taskIndex * 38 }, description: item.description,
        metadata: { priority: item.priority }, ...(item.detailView ? { detailView: item.detailView } : {})
      });
      edges.push(
        { id: `edge-${assignmentId}-${item.id}`, source: assignmentId, target: item.id, type: "dependency" },
        { id: `edge-${item.id}-taste`, source: item.id, target: `taste-${key}`, type: item.status === "blocked" ? "blocked" : "dependency", blocksTaste: item.status !== "done" }
      );
      taskIndex += 1;
    }
    deliveryGroups.push({
      id: `group-${key}-${group.disciplineId}`, label: group.label, disciplineId: group.disciplineId, assignmentId,
      ownerEmail: group.ownerEmail || assigneeByDiscipline[group.disciplineId], ownerName: group.ownerLabel,
      dueDate: group.dueDate || "Planejado", order: groupIndex, taskIds: groupTasks.map(({ id }) => id)
    });
  }
  nodes.push({
    id: `taste-${key}`, type: "taste", label: checkpoint, subtitle: "Review gate", tasteStatus: "notStarted",
    disciplineId: "directing", phaseId, position: { x: 850, y: 320 }
  });
  return {
    key, sourceGraphKey, sourceNodeKey, title, description, ownerEmail, status, type: "masterActivity",
    graphKey: `activity:${key}`, nodes, edges, tasks: allTasks, deliveryGroups,
    primaryTasteId: `taste-${key}`,
    checkpoints: [{ id: `checkpoint-${key}`, label: checkpoint, status: "notStarted", order: 0 }]
  };
}

function group(disciplineId, label, ownerLabel, tasks) {
  return { disciplineId, label, ownerLabel, ownerEmail: assigneeByDiscipline[disciplineId], tasks };
}

function masterNode(id, type, label, subtitle, phaseId, disciplineId, x, y, withDetail = true, extra = {}) {
  return {
    id, type, label, subtitle, phaseId, disciplineId, position: { x, y }, ...extra,
    ...(withDetail ? { detailView: { enabled: true, type: "deliveryBreakdown", activityId: id } } : {})
  };
}

function mainActivities() {
  return [
    makeActivity({
      key: "project-start", sourceNodeKey: "project-start", title: "Lia — Production Charter",
      phaseId: "development",
      description: "Consolidar escopo, cânone, governança e condições de produção do longa Lia.", ownerEmail: executiveProducerEmail,
      checkpoint: "Taste de greenlight", groups: [
        group("production", "Produção executiva", "Marina Alves", [
          task("charter-scope", "Aprovar charter criativo", "Fixar formato, gêneros, público 14+, escala aberta e princípio de que espetáculo deve ampliar relação, risco ou tema.", "production", { status: "done", priority: "High", assigneeEmail: executiveProducerEmail, assigneeRole: "Executive approval", evidenceFiles: ["Biblia_do_Filme_LIA_Reescrita.md"] }),
          task("baseline-schedule", "Criar cronograma macro", "Planejar desenvolvimento, pré-produção, 8 sequências LTX, pós, tastes e contingências.", "production", { priority: "High", estimate: "3 dias" }),
          task("budget-capacity", "Dimensionar orçamento e capacidade", "Estimar créditos LTX, armazenamento, render, equipe, finalização, música, revisão e reserva de regeneração.", "production", { priority: "High", estimate: "3 dias", assigneeEmail: executiveProducerEmail, assigneeRole: "Executive approval" }),
          task("rights-ai-policy", "Validar direitos e política de IA", "Registrar autoria, licenças de referências, uso de vozes, consentimentos, créditos e trilha de procedência dos assets.", "production", { priority: "Critical", estimate: "2 dias", assigneeEmail: executiveProducerEmail, assigneeRole: "Executive approval" })
        ]),
        group("ltx", "Governança LTX", "Lucas Menezes", [
          task("ltx-governance", "Definir governança do workspace LTX", "Padronizar projetos, permissões, nomenclatura, versões, seeds, exports e retenção de takes.", "ltx", { priority: "High", estimate: "2 dias" })
        ])
      ]
    }),
    makeActivity({
      key: "production-management", sourceNodeKey: "production-management", title: "Production Management",
      phaseId: "development",
      description: "Operar cronograma, orçamento, riscos, dailies e aprovações do longa.", ownerEmail: assigneeByDiscipline.production,
      checkpoint: "Taste de saúde da produção", groups: [
        group("production", "Coordenação", "Joana Ribeiro", [
          task("production-calendar", "Calendário de produção", "Detalhar marcos, responsáveis, dependências e datas de taste por sequência.", "production", { priority: "High", estimate: "3 dias" }),
          task("production-risk-register", "Registro de riscos", "Cobrir continuidade de personagem, drift de estilo, custo LTX, segurança, atraso de render e perda de versões.", "production", { priority: "High", estimate: "2 dias" }),
          task("production-dailies", "Ritual de dailies", "Definir pauta, critérios, presença, decisões e SLA para feedback dos takes gerados.", "production", { estimate: "1 dia" }),
          task("production-asset-tracker", "Inventário de assets", "Controlar personagens, ambientes, props, vozes, música, prompts e releases aprovados.", "production", { estimate: "3 dias" }),
          task("production-change-control", "Controle de mudanças", "Exigir impacto em cenas, continuidade, custo e regenerações antes de alterar o cânone.", "production", { priority: "High", estimate: "1 dia" }),
          task("production-retrospectives", "Retrospectiva por taste", "Registrar causas de rejeição e atualizar padrões de prompt e aprovação.", "production", { estimate: "1 dia" })
        ])
      ]
    }),
    makeActivity({
      key: "story-canon", sourceNodeKey: "story-canon", title: "Story, Script & Canon",
      phaseId: "development",
      description: "Travar a reescrita canônica e transformar os 70 beats em material filmável e verificável.", ownerEmail: assigneeByDiscipline.writing,
      checkpoint: "Taste de roteiro", groups: [
        group("writing", "Roteiro", "Beatriz Nogueira", [
          task("canon-bible-lock", "Travar bíblia 2.0", "Validar identidade, tema, personagens, tecnologia e final canônico da reescrita integral.", "writing", { status: "done", priority: "Critical", evidenceFiles: ["Biblia_do_Filme_LIA_Reescrita.md"] }),
          task("screenplay-version-lock", "Travar roteiro Fountain reescrito", "Congelar a fonte narrativa principal e registrar hash/versão antes do breakdown.", "writing", { status: "done", priority: "Critical", evidenceFiles: ["LIA_Roteiro_Unificado_Robson_Costa_Reescrito.fountain"] }),
          task("scene-list-lock", "Validar 70 unidades dramáticas", "Confirmar ordem, sluglines, ação e função das cenas nas oito sequências.", "writing", { status: "done", priority: "High", evidenceFiles: ["Lista_de_Cenas_LIA_Reescrita.md"] }),
          task("coverage-resolution", "Auditar notas de coverage", "Verificar que as críticas de Adam, Lia, Clara, terceiro ato, continuidade e falso homicídio foram resolvidas.", "writing", { status: "done", evidenceFiles: ["LIA_Coverage_Profissional.md"] }),
          task("dialogue-table-read", "Mesa de diálogo", "Ler o roteiro com vozes temporárias e revisar subtexto, ritmo, exposição tecnológica e diferenciação vocal.", "writing", { priority: "High", estimate: "2 dias" })
        ]),
        group("continuity", "Continuidade narrativa", "Helena Prado", [
          task("plant-payoff-matrix", "Matriz de plantios e payoffs", "Rastrear anel, mouse, cópia, gerador, cabos, vizinho, cães, ave, sangue, cova e lápide.", "continuity", { priority: "Critical", estimate: "3 dias" }),
          task("character-arc-matrix", "Matriz de arcos", "Mapear escolhas e viradas de Adam, Lia, Clara, David e Kenji ao longo das 70 cenas.", "continuity", { priority: "High", estimate: "3 dias" }),
          task("technology-rules-audit", "Auditoria das regras tecnológicas", "Garantir que memória, continuidade, checkpoint, energia, refrigeração e transporte não se contradigam.", "continuity", { priority: "Critical", estimate: "2 dias" })
        ])
      ]
    }),
    makeActivity({
      key: "visual-development", sourceNodeKey: "visual-development", title: "Visual Bible & World",
      phaseId: "preproduction",
      description: "Definir uma linguagem visual de ficção científica íntima, legível e consistente para o LTX.", ownerEmail: assigneeByDiscipline.art,
      checkpoint: "Taste de lookdev", groups: [
        group("art", "Lookdev", "Camila Rocha", [
          task("visual-thesis", "Tese visual do filme", "Definir contraste entre vida doméstica quente, tecnologia fria e tempestade como colapso físico do controle.", "art", { priority: "High", estimate: "2 dias" }),
          task("sequence-color-scripts", "Color scripts das 8 sequências", "Criar progressão cromática do nascimento do loop à lápide, com transições de tempo e clima.", "art", { priority: "High", estimate: "5 dias" }),
          task("environment-bible", "Bíblia de ambientes", "Travar startup, casa/quarto de Lia, apartamento de Clara, restaurante, supermercado, quintais e terreno ermo.", "art", { priority: "High", estimate: "5 dias" }),
          task("prop-bible", "Bíblia de props", "Travar servidor de quatro nós, anel, impressora, mouse, miniatura, geradores, cabos, no-breaks e lápide.", "art", { estimate: "4 dias" }),
          task("lighting-weather-bible", "Luz, clima e água", "Definir dia/noite, parede imersiva, chuva, alagamento, apagão e retorno da rede sem perder continuidade.", "art", { priority: "High", estimate: "4 dias" }),
          task("camera-language", "Linguagem de câmera", "Estabelecer lentes, movimentos, cobertura emocional e regras para telas sem excesso de exposição gráfica.", "directing", { assigneeEmail: assigneeByDiscipline.directing, estimate: "3 dias" })
        ])
      ]
    }),
    makeActivity({
      key: "character-system", sourceNodeKey: "character-system", title: "Characters & Continuity",
      phaseId: "preproduction",
      description: "Construir identidades visuais persistentes para personagens humanos, Lia, animais e figurantes.", ownerEmail: assigneeByDiscipline.continuity,
      checkpoint: "Taste de personagens", groups: [
        group("art", "Character design", "Camila Rocha", [
          task("character-adam", "Turnaround — Adam Spencer", "Homem de 33 anos; criar frente, costas, retrato e perfil com figurino por período emocional.", "art", { priority: "Critical", estimate: "3 dias" }),
          task("character-lia-stages", "Sistema visual — A.I.L. / Lia", "Definir interface abstrata, voz jovem, forma infantil de luz e degradação energética sem parecer humana biológica.", "art", { priority: "Critical", estimate: "5 dias" }),
          task("character-clara", "Turnaround — Clara Bennett", "Travar identidade, figurino e sinais de intimidade/distância sem fazê-la parecer antagonista.", "art", { priority: "High", estimate: "3 dias" }),
          task("character-david-kenji", "Turnarounds — David e Kenji", "Diferenciar amigo técnico e investidor responsável por idade, silhueta, postura e figurino.", "art", { estimate: "4 dias" }),
          task("character-neighbor-animals", "Vizinho, gato, ave e cães", "Criar referências discretas que suportem plantios e payoffs sem denunciar o suspense.", "art", { estimate: "4 dias" }),
          task("reference-sheet-template", "Template de reference sheet", "Adaptar o gerador de turnarounds do projeto para referências consistentes usadas no LTX.", "art", { status: "done", evidenceFiles: ["prompt for storyboard.odt"], estimate: "1 dia" })
        ]),
        group("continuity", "Continuidade visual", "Helena Prado", [
          task("costume-time-continuity", "Mapa de figurino e passagem do tempo", "Controlar onze meses, estações, ferimentos, barro, sangue, cabelo e envelhecimento visual.", "continuity", { priority: "High", estimate: "3 dias" }),
          task("identity-reference-index", "Índice de referências por ID", "Atribuir IDs imutáveis a cada personagem, look, prop e variação aprovada.", "continuity", { priority: "Critical", estimate: "2 dias" })
        ])
      ]
    }),
    makeActivity({
      key: "ltx-pipeline", sourceNodeKey: "ltx-pipeline", title: "LTX Production Pipeline",
      phaseId: "preproduction",
      description: "Preparar o LTX para geração reprodutível, continuidade e handoff editorial de um longa de 70 cenas.", ownerEmail: assigneeByDiscipline.ltx,
      checkpoint: "Taste de prontidão LTX", groups: [
        group("ltx", "Pipeline LTX", "Lucas Menezes", [
          task("ltx-workspace", "Configurar workspace e permissões", "Criar projeto Lia, coleções, papéis, nomenclatura e política de retenção no LTX.", "ltx", { priority: "Critical", estimate: "1 dia" }),
          task("ltx-reference-library", "Biblioteca de referências", "Cadastrar IDs aprovados de personagens, ambientes, props, paletas e lentes.", "ltx", { priority: "Critical", estimate: "4 dias" }),
          task("ltx-prompt-templates", "Templates de prompts", "Criar templates para establishing, diálogo, ação, inserts, Lia/VFX e tempestade com negative constraints.", "ltx", { priority: "High", estimate: "3 dias" }),
          task("ltx-storyboard-template", "Template de storyboard", "Adaptar o prompt 3×5, 16:9 e 15 painéis às cenas do longa e às referências aprovadas.", "ltx", { status: "done", evidenceFiles: ["prompt for storyboard.odt"], estimate: "1 dia" }),
          task("ltx-shot-versioning", "Versionamento de shots e seeds", "Registrar scene/shot/take, modelo, seed, referências, prompt, duração e motivo de rejeição.", "ltx", { priority: "Critical", estimate: "2 dias" }),
          task("ltx-generation-protocol", "Protocolo de geração e regeneração", "Definir quantidade de takes, critério de shortlist, continuidade e teto de custo por shot.", "ltx", { priority: "High", estimate: "2 dias" }),
          task("ltx-export-handoff", "Handoff para montagem", "Padronizar codec, resolução, handles, áudio guia, timecode, slate e manifest de exportação.", "ltx", { priority: "High", estimate: "2 dias" }),
          task("ltx-pilot-scene", "Piloto ponta a ponta", "Executar uma cena doméstica e uma cena de tempestade para validar personagens, câmera, custo e conform.", "ltx", { priority: "Critical", estimate: "4 dias" })
        ])
      ]
    }),
    makeActivity({
      key: "post-editing", sourceNodeKey: "post-editing", title: "Editorial & Picture Lock",
      phaseId: "postproduction",
      description: "Transformar selects LTX em narrativa contínua, rítmica e tecnicamente conformada.", ownerEmail: assigneeByDiscipline.editing,
      checkpoint: "Taste de picture lock", groups: [
        group("editing", "Montagem", "Diego Martins", [
          task("edit-ingest", "Ingest e manifests", "Conferir scene/shot/take, fps, resolução, handles, áudio guia e metadados de origem.", "editing", { priority: "High", estimate: "3 dias" }),
          task("edit-assemblies", "Assemblies das 8 sequências", "Montar selects por sequência e preservar intenção/função das 70 unidades dramáticas.", "editing", { priority: "High", estimate: "8 dias" }),
          task("edit-feature-cut", "Corte integral do longa", "Consolidar ritmo, elipses, passagem de onze meses e progressão do suspense final.", "editing", { priority: "Critical", estimate: "8 dias" }),
          task("edit-screen-reduction", "Reduzir exposição por telas", "Substituir interfaces explicativas por ação, som, atuação e inserts indispensáveis.", "editing", { estimate: "3 dias" }),
          task("edit-test-screening", "Sessão de taste do corte", "Avaliar compreensão de continuidade, relação Adam/Lia, posição de Clara e falso homicídio.", "editing", { priority: "High", estimate: "2 dias" }),
          task("edit-picture-lock", "Travar picture lock", "Resolver notas aprovadas, congelar duração e emitir EDL/XML/AAF para finalização.", "editing", { priority: "Critical", estimate: "3 dias" })
        ])
      ]
    }),
    makeActivity({
      key: "post-vfx", sourceNodeKey: "post-vfx", title: "VFX & Finishing",
      phaseId: "postproduction",
      description: "Finalizar Lia, ambientes tecnológicos, tempestade e continuidade visual do longa.", ownerEmail: assigneeByDiscipline.vfx,
      checkpoint: "Taste de VFX", groups: [
        group("vfx", "VFX", "André Lima", [
          task("vfx-lia", "Lia: luz, partículas e degradação", "Travar presença, contato na parede, cópia parcial, perda de energia e morte sem drift entre shots.", "vfx", { priority: "Critical", estimate: "12 dias" }),
          task("vfx-server-interfaces", "Servidor e interfaces diegéticas", "Criar estados dos quatro nós, divergência, checkpoint e leituras energéticas legíveis sem excesso.", "vfx", { priority: "High", estimate: "6 dias" }),
          task("vfx-immersive-wall", "Parede imersiva", "Integrar perspectiva, sensores, reflexos e silhuetas de Adam/Lia.", "vfx", { estimate: "6 dias" }),
          task("vfx-storm-flood", "Tempestade, chuva e alagamento", "Unificar extensão climática, água, árvore, ruas e quintais com risco físico crível.", "vfx", { priority: "High", estimate: "8 dias" }),
          task("vfx-electrical", "Energia, cabos e choque", "Finalizar gerador, proteção diferencial, faíscas e continuidade do falso mistério com segurança visual.", "vfx", { priority: "High", estimate: "5 dias" }),
          task("vfx-cleanup", "Cleanup e continuidade", "Remover artefatos de geração, corrigir mãos/olhares, flicker, logos e inconsistências de props.", "vfx", { priority: "Critical", estimate: "10 dias" })
        ])
      ]
    }),
    makeActivity({
      key: "post-sound", sourceNodeKey: "post-sound", title: "Sound, Voice & Music",
      phaseId: "postproduction",
      description: "Construir o arco sonoro de Lia e sustentar intimidade, tecnologia e sobrevivência.", ownerEmail: assigneeByDiscipline.sound,
      checkpoint: "Taste de mix", groups: [
        group("sound", "Som e música", "Sofia Carvalho", [
          task("sound-lia-voice", "Arco vocal de A.I.L. / Lia", "Definir voz inicial funcional, escolha jovem, maturação, cópia sem afeto e perda de energia.", "sound", { priority: "Critical", estimate: "6 dias" }),
          task("sound-server-motif", "Motivo do servidor", "Criar camadas dos quatro nós, sincronização, refrigeração, checkpoint e silêncio pós-morte.", "sound", { priority: "High", estimate: "5 dias" }),
          task("sound-storm-battery", "Tempestade e relógio energético", "Transformar chuva, bips, bateria, gerador e queda de fonte em progressão dramática.", "sound", { priority: "Critical", estimate: "6 dias" }),
          task("sound-dialogue-foley", "Diálogo, ambientes e foley", "Editar vozes, casa, startup, restaurante, animais, cabos, muro e terreno com continuidade espacial.", "sound", { estimate: "8 dias" }),
          task("sound-score", "Score temático", "Compor temas de continuidade, parentesco, controle e presença sem sentimentalismo excessivo.", "sound", { priority: "High", estimate: "8 dias" }),
          task("sound-final-mix", "Mixagem final", "Entregar stems e mix cinema/streaming preservando inteligibilidade e dinâmica do apagão.", "sound", { priority: "Critical", estimate: "5 dias" })
        ])
      ]
    }),
    makeActivity({
      key: "final-delivery", sourceNodeKey: "final-delivery", title: "Final Master & Delivery",
      phaseId: "delivery",
      description: "Concluir cor, som, acessibilidade, legal, QC e preservação dos masters do longa Lia.", ownerEmail: executiveProducerEmail,
      checkpoint: "Taste de master final", groups: [
        group("vfx", "Imagem final", "André Lima", [
          task("delivery-color", "Color grade e HDR/SDR", "Consolidar arco cromático, Lia luminosa, noite da tempestade e manhã da resolução.", "vfx", { priority: "Critical", estimate: "5 dias" }),
          task("delivery-image-qc", "QC de imagem", "Revisar flicker, artefatos IA, safe areas, blacks, flashes e consistência de versões.", "vfx", { priority: "Critical", estimate: "3 dias" })
        ]),
        group("sound", "Áudio final", "Sofia Carvalho", [
          task("delivery-audio-masters", "Masters de áudio", "Gerar 5.1, estéreo, M&E e stems com loudness e sincronismo aprovados.", "sound", { priority: "Critical", estimate: "3 dias" })
        ]),
        group("production", "Entrega e arquivo", "Marina Alves", [
          task("delivery-credits-legal", "Créditos e legal", "Conferir autoria, licenças, fontes IA, vozes, música, marcas, classificação e avisos.", "production", { priority: "Critical", estimate: "3 dias", assigneeEmail: executiveProducerEmail, assigneeRole: "Executive approval" }),
          task("delivery-accessibility", "Legendas e acessibilidade", "Criar PT-BR, tradução-base, SDH e audiodescrição respeitando termos tecnológicos.", "production", { priority: "High", estimate: "5 dias" }),
          task("delivery-packages", "Pacotes de distribuição", "Gerar DCP, ProRes master, screener, trailer assets, checksums e manifests.", "production", { priority: "Critical", estimate: "4 dias", assigneeEmail: executiveProducerEmail, assigneeRole: "Executive approval" }),
          task("delivery-archive", "Arquivo de preservação", "Preservar roteiro, projeto LTX, prompts, seeds, referências, takes, timeline, masters e documentação.", "production", { priority: "Critical", estimate: "3 dias" })
        ])
      ]
    })
  ];
}

function sequenceActivity(sequence, scenes) {
  const key = `sequence-${sequence.number}`;
  const sceneTasks = scenes.map((scene) => task(
    scene.id,
    `Cena ${scene.number} — ${scene.title}`,
    `${scene.slugline}. ${scene.description} Função dramática: ${scene.function}`,
    "directing",
    {
      assigneeEmail: assigneeByDiscipline.directing,
      assigneeRole: "Scene owner",
      priority: [1, 19, 34, 38, 43, 48, 53, 61, 63, 67, 68, 69, 70].includes(scene.number) ? "Critical" : "High",
      estimate: scene.slugline.includes("MONTAGEM") ? "4 dias" : "3 dias",
      detailView: { enabled: true, type: "deliveryBreakdown", activityId: scene.id },
      metadata: { sceneNumber: scene.number, sequence: scene.sequence, slugline: scene.slugline, dramaticFunction: scene.function }
    }
  ));
  return makeActivity({
    key, sourceNodeKey: key, title: `Sequência ${sequence.number} — ${sequence.title}`,
    phaseId: "ltx-production",
    description: `${sequence.movement}. Produzir ${scenes.length} cenas canônicas no LTX e aprovar continuidade narrativa, visual e sonora.`,
    ownerEmail: assigneeByDiscipline.directing, checkpoint: `Taste da sequência ${sequence.number}`, groups: [
      group("directing", `Pacotes de cena (${scenes.length})`, "Rafael Costa", sceneTasks),
      group("continuity", "Continuidade da sequência", "Helena Prado", [
        task(`${key}-continuity`, "Passagem de continuidade", "Validar personagens, figurino, props, tempo, clima, entradas/saídas e plantios/payoffs desta sequência.", "continuity", { priority: "High", estimate: "2 dias" }),
        task(`${key}-canon-audit`, "Auditoria de função dramática", "Confirmar que cada cena preserva sua função canônica e que cortes não removem causalidade necessária.", "continuity", { priority: "Critical", estimate: "1 dia" })
      ]),
      group("ltx", "Dailies e handoff", "Lucas Menezes", [
        task(`${key}-ltx-dailies`, "Consolidar dailies LTX", "Revisar selects, rejeições, custo, drift de identidade e necessidades de regeneração da sequência.", "ltx", { priority: "High", estimate: "2 dias" }),
        task(`${key}-editorial-handoff`, "Handoff editorial", "Entregar takes aprovados, handles, áudio guia e manifest para montagem.", "editing", { assigneeEmail: assigneeByDiscipline.editing, priority: "High", estimate: "2 dias" })
      ])
    ]
  });
}

function sceneActivity(scene) {
  const key = scene.id;
  const context = `${scene.slugline}. ${scene.description} Função: ${scene.function}`;
  return makeActivity({
    key, sourceGraphKey: `activity:sequence-${scene.sequence}`, sourceNodeKey: scene.id,
    phaseId: "ltx-production",
    title: `Cena ${scene.number} — ${scene.title}`, description: context,
    ownerEmail: assigneeByDiscipline.directing, checkpoint: `Taste da cena ${scene.number}`, groups: [
      group("production", "Produção da cena", "Joana Ribeiro", [
        task(`${key}-production-brief`, "Liberar pacote de produção da cena", `Confirmar dependências, responsáveis, referências aprovadas, orçamento de créditos LTX, prazo e riscos antes de iniciar a cena ${scene.number}: ${context}`, "production", {
          assigneeRole: "Scene production coordinator", priority: "High", estimate: "0,5 dia",
          metadata: { deliverable: "Brief de produção liberado", acceptance: "Todas as áreas confirmadas e sem dependência bloqueante" }
        })
      ]),
      group("writing", "Roteiro da cena", "Beatriz Nogueira", [
        task(`${key}-breakdown`, "Travar beats, ação e diálogo", `Extrair e congelar os beats, intenção, subtexto, falas, exposição tecnológica e virada dramática de ${context}`, "writing", {
          assigneeRole: "Scene writer", priority: "High", estimate: "0,5 dia",
          metadata: { sceneNumber: scene.number, slugline: scene.slugline, dramaticFunction: scene.function, deliverable: "Página de cena anotada e travada" }
        })
      ]),
      group("continuity", "Continuidade da cena", "Helena Prado", [
        task(`${key}-continuity-map`, "Mapear continuidade e causalidade", `Registrar estado de personagens, figurino, Lia, props, ferimentos, clima, horário, entradas/saídas e plantios/payoffs da cena ${scene.number}; validar a ligação com as cenas anterior e seguinte.`, "continuity", {
          assigneeRole: "Scene continuity supervisor", priority: "Critical", estimate: "0,5 dia",
          metadata: { deliverable: "Matriz de continuidade da cena", acceptance: "Sem contradição narrativa ou visual aberta" }
        })
      ]),
      group("directing", "Direção e decupagem", "Rafael Costa", [
        task(`${key}-performance-blocking`, "Definir intenção, performance e blocking", `Converter a função “${scene.function}” em objetivos de atuação, ritmo, posições, olhares, ações e relação espacial de cada beat da cena ${scene.number}.`, "directing", {
          assigneeRole: "Scene director", priority: "Critical", estimate: "0,5 dia",
          metadata: { deliverable: "Mapa de performance e blocking" }
        }),
        task(`${key}-shot-plan`, "Aprovar decupagem e cobertura", `Definir shots numerados, enquadramento, lente, movimento, duração, transições e inserts obrigatórios para cobrir ${scene.slugline} sem redundância.`, "directing", {
          assigneeRole: "Scene director", priority: "Critical", estimate: "0,5 dia",
          metadata: { deliverable: "Shot list aprovada", naming: `LIA_S${String(scene.number).padStart(3, "0")}_SH###` }
        })
      ]),
      group("art", "Storyboard e referências", "Camila Rocha", [
        task(`${key}-storyboard`, "Montar storyboard e pacote visual", `Criar storyboard 16:9 da decupagem aprovada e anexar IDs imutáveis de personagens, versões de Lia, figurino, ambiente, props, paleta, luz, clima e composição para cada shot.`, "art", {
          assigneeRole: "Scene art lead", priority: "Critical", estimate: "1 dia",
          metadata: { panelTarget: 15, sourceTemplate: "prompt for storyboard.odt", deliverable: "Storyboard e reference pack por shot" }
        })
      ]),
      group("ltx", "Geração LTX", "Lucas Menezes", [
        task(`${key}-ltx-setup`, "Configurar shots, prompts e referências no LTX", `Criar a cena ${scene.number} no LTX, cadastrar cada shot, vincular reference IDs, aplicar negative constraints e escrever prompts que expressem ação, câmera, luz e continuidade aprovadas.`, "ltx", {
          assigneeRole: "LTX scene builder", priority: "Critical", estimate: "0,5 dia",
          metadata: { platform: "LTX", deliverable: "Shots configurados e prontos para geração" }
        }),
        task(`${key}-ltx-generation`, "Gerar, iterar e selecionar takes no LTX", `Montar prompts por shot, vincular IDs de referência, gerar takes, registrar seeds/modelos e selecionar material que preserve ${scene.function}`, "ltx", {
          assigneeRole: "LTX generation supervisor",
          priority: "Critical", estimate: scene.slugline.includes("MONTAGEM") ? "3 dias" : "2 dias",
          metadata: { platform: "LTX", requiredManifest: ["scene", "shot", "take", "model", "seed", "references", "prompt", "duration", "decision"] }
        }),
        task(`${key}-ltx-selects`, "Fechar selects e manifest da cena", `Comparar takes por continuidade, atuação, legibilidade, artefatos e custo; aprovar um select e um backup por shot da cena ${scene.number}, registrando toda rejeição no manifest.`, "ltx", {
          assigneeRole: "LTX dailies supervisor", priority: "Critical", estimate: "0,5 dia",
          metadata: { platform: "LTX", deliverable: "Selects, backups e manifest reproduzível" }
        })
      ]),
      group("editing", "Montagem da cena", "Diego Martins", [
        task(`${key}-finish`, "Montar e conformar selects", `Ingerir os takes aprovados da cena ${scene.number}, conferir slate/fps/resolução/handles, construir a montagem pelo ritmo dramático e devolver necessidades objetivas de pick-up.`, "editing", {
          assigneeRole: "Scene editor", priority: "High", estimate: "1 dia",
          metadata: { deliverable: "Assembly conformado com handles", reviews: ["Editorial", "Continuity"] }
        })
      ]),
      group("vfx", "VFX da cena", "André Lima", [
        task(`${key}-vfx-cleanup`, "Corrigir artefatos e compor elementos", `Executar cleanup de artefatos gerativos, estabilizar identidades, mãos, telas e geometria e compor Lia, chuva, energia ou interfaces quando presentes na cena ${scene.number}.`, "vfx", {
          assigneeRole: "Scene VFX supervisor", priority: "High", estimate: "1 dia",
          metadata: { deliverable: "VFX temp aprovado para picture lock", acceptance: "Sem artefato distrativo em reprodução 100%" }
        })
      ]),
      group("sound", "Som da cena", "Sofia Carvalho", [
        task(`${key}-sound-pass`, "Construir voz, ambientes e som provisório", `Editar vozes temporárias, room tone, foley, efeitos tecnológicos, perspectiva sonora e música provisória da cena ${scene.number}, preservando clareza emocional e transições.`, "sound", {
          assigneeRole: "Scene sound supervisor", priority: "High", estimate: "1 dia",
          metadata: { deliverable: "Stem provisório sincronizado", reviews: ["Dialogue", "Ambience", "Foley", "Music"] }
        })
      ])
    ]
  });
}

export function buildLiaProductionPlan(sceneMarkdown) {
  const scenes = parseLiaScenes(sceneMarkdown);
  if (scenes.length !== 70 || scenes.some((scene, index) => scene.number !== index + 1 || !scene.sequence)) {
    throw new Error(`Expected the 70 canonical Lia scenes in order; parsed ${scenes.length}.`);
  }
  const main = mainActivities();
  const sequences = sequenceMetadata.map((sequence) => sequenceActivity(sequence, scenes.filter((scene) => scene.sequence === sequence.number)));
  const sceneDetails = scenes.map(sceneActivity);
  const activityKeys = new Set([...main, ...sequences, ...sceneDetails].map(({ key }) => key));
  const nodes = [
    masterNode("project-start", "master", "Lia", "FEATURE FILM PRODUCTION", "development", "production", 70, 310),
    masterNode("production-management", "task", "Gestão de Produção", "Cronograma · Orçamento · Riscos", "development", "production", 210, 590, true, { status: "todo" }),
    masterNode("story-canon", "task", "Roteiro e Cânone", "70 cenas canônicas", "development", "writing", 220, 310, true, { status: "inProgress" }),
    masterNode("taste-script", "taste", "TASTE — SCRIPT LOCK", "Canon and screenplay", "development", "directing", 350, 310, false, { tasteStatus: "partial" }),
    masterNode("visual-development", "task", "Bíblia Visual e Mundo", "Locações · Props · Câmera", "preproduction", "art", 480, 155, true, { status: "todo" }),
    masterNode("character-system", "task", "Personagens e Continuidade", "Sistema de referências de identidade", "preproduction", "continuity", 480, 310, true, { status: "todo" }),
    masterNode("ltx-pipeline", "task", "Pipeline de Produção LTX", "Prompts · Seeds · Handoff", "preproduction", "ltx", 480, 465, true, { status: "todo" }),
    masterNode("taste-preproduction", "taste", "TASTE — PRODUCTION READY", "Lookdev and LTX pilot", "preproduction", "directing", 620, 310, false, { tasteStatus: "notStarted" }),
    ...sequenceMetadata.map((sequence, index) => masterNode(
      `sequence-${sequence.number}`, "task", `SEQUÊNCIA ${sequence.number} — ${sequence.title.toUpperCase()}`, sequence.movement,
      "ltx-production", "directing", 760, 45 + index * 76, true, { status: "todo" }
    )),
    masterNode("taste-picture-lock", "taste", "TASTE — PICTURE LOCK", "All eight sequences", "ltx-production", "directing", 950, 310, false, { tasteStatus: "notStarted" }),
    masterNode("post-editing", "task", "Montagem e Picture Lock", "Assembly · Corte · Lock", "postproduction", "editing", 1110, 180, true, { status: "todo" }),
    masterNode("post-vfx", "task", "VFX e Finalização", "Lia · Tempestade · Cleanup", "postproduction", "vfx", 1110, 310, true, { status: "todo" }),
    masterNode("post-sound", "task", "Som, Voz e Música", "Voz · Trilha · Mix", "postproduction", "sound", 1110, 440, true, { status: "todo" }),
    masterNode("taste-final", "taste", "TASTE — FINAL MASTER", "Image · Sound · Story", "postproduction", "directing", 1280, 310, false, { tasteStatus: "notStarted" }),
    masterNode("final-delivery", "task", "Master Final e Entrega", "DCP · ProRes · Arquivo", "delivery", "production", 1410, 310, true, { status: "todo" }),
    masterNode("release-lia", "milestone", "RELEASE — LIA 1.0", "Master aprovado e publicado", "delivery", "production", 1490, 310, false)
  ];
  const edges = [
    { id: "start-production", source: "project-start", target: "production-management", type: "dependency" },
    { id: "start-story", source: "project-start", target: "story-canon", type: "dependency" },
    { id: "story-script-taste", source: "story-canon", target: "taste-script", type: "dependency", blocksTaste: true },
    ...["visual-development", "character-system", "ltx-pipeline"].map((target) => ({ id: `script-${target}`, source: "taste-script", target, type: "approved" })),
    ...["visual-development", "character-system", "ltx-pipeline"].map((source) => ({ id: `${source}-preprod-taste`, source, target: "taste-preproduction", type: "dependency", blocksTaste: true })),
    ...sequenceMetadata.map((sequence) => ({ id: `preprod-sequence-${sequence.number}`, source: "taste-preproduction", target: `sequence-${sequence.number}`, type: "approved" })),
    ...sequenceMetadata.map((sequence) => ({ id: `sequence-${sequence.number}-picture`, source: `sequence-${sequence.number}`, target: "taste-picture-lock", type: "dependency", blocksTaste: true })),
    ...["post-editing", "post-vfx", "post-sound"].map((target) => ({ id: `picture-${target}`, source: "taste-picture-lock", target, type: "approved" })),
    ...["post-editing", "post-vfx", "post-sound"].map((source) => ({ id: `${source}-final-taste`, source, target: "taste-final", type: "dependency", blocksTaste: true })),
    { id: "final-taste-delivery", source: "taste-final", target: "final-delivery", type: "approved" },
    { id: "management-delivery", source: "production-management", target: "final-delivery", type: "dependency" },
    { id: "delivery-release", source: "final-delivery", target: "release-lia", type: "approved" }
  ];
  for (const node of nodes) {
    const hasWorkDetail = ["master", "task"].includes(node.type);
    if (hasWorkDetail && !activityKeys.has(node.detailView?.activityId)) throw new Error(`Missing activity detail for ${node.id}.`);
    if (!hasWorkDetail && node.detailView) throw new Error(`Structural node ${node.id} must not have an activity detail.`);
  }
  return {
    account: liaAccount,
    sequences: sequenceMetadata,
    phases: liaPhases,
    disciplines: liaDisciplines,
    scenes,
    master: {
      graphKey: "master", name: "Lia — Production Master Graph",
      settings: { viewMode: "master", includeDependencies: true, activityDetailDefaults: { enabledForAllNodes: true, type: "deliveryBreakdown" }, layout: { direction: "horizontal", rowGap: 32 } },
      nodes, edges
    },
    activities: [...main, ...sequences, ...sceneDetails]
  };
}
