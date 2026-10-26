// Type identifiers are interoperability facts, checked against Zotero's public API and CSL 1.0.2.
// Product labels, grouping, icons and field rules are independently maintained by Folio.
export const CSL_TYPES = [
  'article',
  'article-journal',
  'article-magazine',
  'article-newspaper',
  'bill',
  'book',
  'broadcast',
  'chapter',
  'classic',
  'collection',
  'dataset',
  'document',
  'entry',
  'entry-dictionary',
  'entry-encyclopedia',
  'event',
  'figure',
  'graphic',
  'hearing',
  'interview',
  'legal_case',
  'legislation',
  'manuscript',
  'map',
  'motion_picture',
  'musical_score',
  'pamphlet',
  'paper-conference',
  'patent',
  'performance',
  'periodical',
  'personal_communication',
  'post',
  'post-weblog',
  'regulation',
  'report',
  'review',
  'review-book',
  'software',
  'song',
  'speech',
  'standard',
  'thesis',
  'treaty',
  'webpage',
] as const;
export const ITEM_TYPES = [
  {
    id: 'journalArticle',
    label: '期刊论文',
    csl: 'article-journal',
    group: '学术文献',
    icon: 'Article',
    fields: ['issn'],
  },
  {
    id: 'conferencePaper',
    label: '会议论文',
    csl: 'paper-conference',
    group: '学术文献',
    icon: 'PresentationChart',
    fields: ['eventTitle', 'eventPlace'],
  },
  {
    id: 'preprint',
    label: '预印本',
    csl: 'article',
    group: '学术文献',
    icon: 'FileArrowUp',
    fields: ['archive', 'archiveLocation'],
  },
  {
    id: 'thesis',
    label: '学位论文',
    csl: 'thesis',
    group: '学术文献',
    icon: 'GraduationCap',
    fields: ['genre', 'publisherPlace'],
  },
  {
    id: 'report',
    label: '报告',
    csl: 'report',
    group: '学术文献',
    icon: 'ChartBar',
    fields: ['number', 'genre', 'publisherPlace'],
  },
  {
    id: 'manuscript',
    label: '手稿',
    csl: 'manuscript',
    group: '学术文献',
    icon: 'Notebook',
    fields: ['genre', 'archive'],
  },
  {
    id: 'book',
    label: '图书',
    csl: 'book',
    group: '图书与资料',
    icon: 'BookOpen',
    fields: ['isbn', 'edition', 'publisherPlace', 'numberOfPages'],
  },
  {
    id: 'bookSection',
    label: '图书章节',
    csl: 'chapter',
    group: '图书与资料',
    icon: 'Bookmarks',
    fields: ['isbn', 'edition', 'publisherPlace'],
  },
  {
    id: 'dictionaryEntry',
    label: '词典条目',
    csl: 'entry-dictionary',
    group: '图书与资料',
    icon: 'Book',
    fields: ['edition', 'publisherPlace'],
  },
  {
    id: 'encyclopediaArticle',
    label: '百科条目',
    csl: 'entry-encyclopedia',
    group: '图书与资料',
    icon: 'Books',
    fields: ['edition', 'publisherPlace'],
  },
  {
    id: 'magazineArticle',
    label: '杂志文章',
    csl: 'article-magazine',
    group: '图书与资料',
    icon: 'ArticleMedium',
    fields: ['issn'],
  },
  {
    id: 'newspaperArticle',
    label: '报纸文章',
    csl: 'article-newspaper',
    group: '图书与资料',
    icon: 'Newspaper',
    fields: ['section'],
  },
  {
    id: 'document',
    label: '文档',
    csl: 'document',
    group: '图书与资料',
    icon: 'FileText',
    fields: ['genre'],
  },
  {
    id: 'map',
    label: '地图',
    csl: 'map',
    group: '图书与资料',
    icon: 'MapTrifold',
    fields: ['scale', 'publisherPlace'],
  },
  {
    id: 'dataset',
    label: '数据集',
    csl: 'dataset',
    group: '数字资源',
    icon: 'Database',
    fields: ['version', 'archive'],
  },
  {
    id: 'computerProgram',
    label: '软件',
    csl: 'software',
    group: '数字资源',
    icon: 'Code',
    fields: ['version', 'medium'],
  },
  { id: 'webpage', label: '网页', csl: 'webpage', group: '数字资源', icon: 'Globe', fields: [] },
  {
    id: 'blogPost',
    label: '博客文章',
    csl: 'post-weblog',
    group: '数字资源',
    icon: 'Browser',
    fields: [],
  },
  {
    id: 'forumPost',
    label: '论坛帖子',
    csl: 'post',
    group: '数字资源',
    icon: 'ChatsCircle',
    fields: [],
  },
  {
    id: 'standard',
    label: '标准',
    csl: 'standard',
    group: '法律与标准',
    icon: 'Ruler',
    fields: ['number', 'publisherPlace'],
  },
  {
    id: 'patent',
    label: '专利',
    csl: 'patent',
    group: '法律与标准',
    icon: 'Certificate',
    fields: ['number', 'authority', 'jurisdiction'],
  },
  {
    id: 'statute',
    label: '法律',
    csl: 'legislation',
    group: '法律与标准',
    icon: 'Scroll',
    fields: ['number', 'section', 'jurisdiction'],
  },
  {
    id: 'bill',
    label: '法案',
    csl: 'bill',
    group: '法律与标准',
    icon: 'Scales',
    fields: ['number', 'authority', 'jurisdiction'],
  },
  {
    id: 'case',
    label: '司法案例',
    csl: 'legal_case',
    group: '法律与标准',
    icon: 'Gavel',
    fields: ['number', 'authority', 'jurisdiction'],
  },
  {
    id: 'hearing',
    label: '听证会',
    csl: 'hearing',
    group: '法律与标准',
    icon: 'UsersThree',
    fields: ['number', 'authority'],
  },
  {
    id: 'presentation',
    label: '演示文档',
    csl: 'speech',
    group: '媒体与交流',
    icon: 'Presentation',
    fields: ['eventTitle', 'eventPlace', 'genre'],
  },
  {
    id: 'interview',
    label: '访谈',
    csl: 'interview',
    group: '媒体与交流',
    icon: 'MicrophoneStage',
    fields: ['medium'],
  },
  {
    id: 'film',
    label: '电影',
    csl: 'motion_picture',
    group: '媒体与交流',
    icon: 'FilmStrip',
    fields: ['medium'],
    genre: 'film',
  },
  {
    id: 'videoRecording',
    label: '视频',
    csl: 'motion_picture',
    group: '媒体与交流',
    icon: 'VideoCamera',
    fields: ['medium'],
    genre: 'video',
  },
  {
    id: 'audioRecording',
    label: '音频',
    csl: 'song',
    group: '媒体与交流',
    icon: 'Headphones',
    fields: ['medium'],
    genre: 'audio recording',
  },
  {
    id: 'podcast',
    label: '播客',
    csl: 'broadcast',
    group: '媒体与交流',
    icon: 'Microphone',
    fields: ['number'],
    genre: 'podcast',
  },
  {
    id: 'radioBroadcast',
    label: '电台广播',
    csl: 'broadcast',
    group: '媒体与交流',
    icon: 'Radio',
    fields: ['number'],
    genre: 'radio-broadcast',
  },
  {
    id: 'tvBroadcast',
    label: '电视广播',
    csl: 'broadcast',
    group: '媒体与交流',
    icon: 'Television',
    fields: ['number'],
    genre: 'television-broadcast',
  },
  {
    id: 'artwork',
    label: '艺术品',
    csl: 'graphic',
    group: '媒体与交流',
    icon: 'Image',
    fields: ['medium', 'archive'],
  },
  {
    id: 'email',
    label: '电子邮件',
    csl: 'personal_communication',
    group: '媒体与交流',
    icon: 'EnvelopeSimple',
    fields: ['recipient'],
    genre: 'email',
  },
  {
    id: 'letter',
    label: '信件',
    csl: 'personal_communication',
    group: '媒体与交流',
    icon: 'EnvelopeOpen',
    fields: ['recipient', 'archive'],
    genre: 'letter',
  },
  {
    id: 'instantMessage',
    label: '即时消息',
    csl: 'personal_communication',
    group: '媒体与交流',
    icon: 'ChatCircleText',
    fields: ['recipient'],
    genre: 'instant message',
  },
] as const;
export type ItemType = (typeof ITEM_TYPES)[number]['id'];
export type CSLType = (typeof CSL_TYPES)[number];
export const ITEM_TYPE_IDS = ITEM_TYPES.map((t) => t.id) as [ItemType, ...ItemType[]];
export const TYPE_GROUPS = [...new Set(ITEM_TYPES.map((t) => t.group))];
export function itemDefinition(p: { itemType?: string; type?: string }) {
  return (
    ITEM_TYPES.find((t) => t.id === p.itemType) ||
    ITEM_TYPES.find((t) => t.csl === p.type) ||
    ITEM_TYPES.find((t) => t.id === 'document')!
  );
}
export function normalizeItemType(
  input: { itemType?: string; type?: string },
  current?: { itemType?: string; type?: string },
) {
  const definition = itemDefinition(
    input.itemType ? input : input.type ? { type: input.type } : current || { type: 'article' },
  );
  return {
    itemType: definition.id,
    type: input.itemType ? definition.csl : input.type || current?.type || definition.csl,
  };
}
export const BIBLIO_FIELDS = [
  { key: 'publisherPlace', label: '出版地', csl: 'publisher-place' },
  { key: 'edition', label: '版次', csl: 'edition' },
  { key: 'isbn', label: 'ISBN', csl: 'ISBN' },
  { key: 'issn', label: 'ISSN', csl: 'ISSN' },
  { key: 'number', label: '编号', csl: 'number' },
  { key: 'genre', label: '类型说明', csl: 'genre' },
  { key: 'version', label: '版本', csl: 'version' },
  { key: 'archive', label: '存储机构 / 平台', csl: 'archive' },
  { key: 'archiveLocation', label: '存储编号', csl: 'archive_location' },
  { key: 'eventTitle', label: '活动 / 会议名称', csl: 'event-title' },
  { key: 'eventPlace', label: '活动地点', csl: 'event-place' },
  { key: 'jurisdiction', label: '司法辖区', csl: 'jurisdiction' },
  { key: 'authority', label: '颁发机构 / 法院', csl: 'authority' },
  { key: 'medium', label: '载体', csl: 'medium' },
  { key: 'scale', label: '比例尺', csl: 'scale' },
  { key: 'section', label: '版面 / 条款', csl: 'section' },
  { key: 'numberOfPages', label: '总页数', csl: 'number-of-pages' },
  { key: 'collectionTitle', label: '丛书名称', csl: 'collection-title' },
  { key: 'collectionNumber', label: '丛书编号', csl: 'collection-number' },
  { key: 'status', label: '发表状态', csl: 'status' },
] as const;
export type BiblioField = (typeof BIBLIO_FIELDS)[number]['key'];
export function itemSource(p: {
  itemType?: string;
  type?: string;
  containerTitle?: string;
  publisher?: string;
  archive?: string;
  authority?: string;
  recipient?: string;
  eventTitle?: string;
}) {
  const type = itemDefinition(p).id;
  if (type === 'thesis') return { label: '学校', value: p.publisher || '' };
  if (type === 'book') return { label: '出版者', value: p.publisher || '' };
  if (type === 'bookSection') return { label: '书名', value: p.containerTitle || '' };
  if (['manuscript', 'map', 'artwork'].includes(type))
    return { label: '馆藏', value: p.archive || p.publisher || '' };
  if (['patent', 'statute', 'bill', 'case', 'hearing'].includes(type))
    return { label: '机构', value: p.authority || p.publisher || '' };
  if (type === 'dataset') return { label: '仓储', value: p.archive || p.publisher || '' };
  if (type === 'letter') return { label: '收件人', value: p.recipient || '' };
  return {
    label: '出处',
    value: p.containerTitle || p.eventTitle || p.publisher || p.archive || '',
  };
}
export function authorName(author: { family?: string; given?: string; literal?: string }) {
  return (
    author.literal ||
    (/^[\p{Script=Han}]+$/u.test((author.family || '') + (author.given || ''))
      ? [author.family, author.given].filter(Boolean).join('')
      : [author.given, author.family].filter(Boolean).join(' '))
  );
}
