// i18n 基盤（issue #93）: 辞書のキー集合一致（受け入れ条件）+ t のフォールバック +
// 言語切替の購読 + data-i18n 属性の DOM 反映
import { en } from '../../../../src/lib/i18n/en';
import { jaPages } from '../../../../src/lib/i18n/ja.pages';
import { enPages } from '../../../../src/lib/i18n/en.pages';
import { jaApp } from '../../../../src/lib/i18n/ja.app';
import { enApp } from '../../../../src/lib/i18n/en.app';
import { ja } from '../../../../src/lib/i18n/ja';
import {
  registerMessages,
  getUiLanguage,
  isUiLanguage,
  localizeDom,
  onUiLanguageChange,
  setUiLanguage,
  t,
  type MessageKey,
} from '../../../../src/lib/i18n';

afterEach(() => {
  // モジュール内状態を既定言語へ戻す（他テストへの言語漏れを防ぐ）
  setUiLanguage('ja');
});

describe('辞書（ja / en）', () => {
  test.each(['ja', 'en'] as const)('ボタンとリンクの名前は表示文字を連続して含む（%s）', (language) => {
    setUiLanguage(language);
    const pairs: readonly [MessageKey, MessageKey][] = [
      ['adjudicate.quoteAddTarget', 'adjudicate.quoteAddTargetAria'],
      ['adjudicate.showEvidence', 'adjudicate.showEvidenceAria'],
      ['documents.excludeStudyButton', 'documents.excludeStudyAria'],
      ['documents.restoreStudyButton', 'documents.restoreStudyAria'],
      ['schema.enumSuggest', 'schema.enumSuggestAria'],
    ];
    for (const [visible, name] of pairs) {
      expect(t(name, { label: 'Study' })).toContain(t(visible));
    }
    expect(t('dashboard.cellAria', { study: 'Study', section: 'results', decided: 0, total: 1 }))
      .toMatch(/^0 \/ 1:/);
  });

  test('ja / en のキー集合が一致する（受け入れ条件: 両辞書の網羅）', () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(ja).sort());
  });

  test('キーは「画面.要素」形式（小文字始まりのセグメントをドットで 1 回区切る）', () => {
    for (const key of Object.keys(ja)) {
      expect(key).toMatch(/^[a-z][a-zA-Z0-9]*\.[a-z][a-zA-Z0-9]*$/);
    }
  });

  test('全キーの文言が空文字でない', () => {
    for (const value of [...Object.values(ja), ...Object.values(en)]) {
      expect(value).not.toBe('');
    }
  });
});

describe('isUiLanguage', () => {
  test('ja / en のみ真', () => {
    expect(isUiLanguage('ja')).toBe(true);
    expect(isUiLanguage('en')).toBe(true);
    expect(isUiLanguage('fr')).toBe(false);
    expect(isUiLanguage(undefined)).toBe(false);
  });
});

describe('t', () => {
  test('既定言語は ja', () => {
    expect(getUiLanguage()).toBe('ja');
    expect(t('common.cancel')).toBe('キャンセル');
  });

  test('en へ切り替えると en の文言を返す', () => {
    setUiLanguage('en');
    expect(getUiLanguage()).toBe('en');
    expect(t('common.cancel')).toBe('Cancel');
  });

  test('params は {name} プレースホルダを充填する（ja / en とも）', () => {
    expect(t('app.statusProject', { name: '肺炎 SR' })).toBe('プロジェクト: 肺炎 SR');
    setUiLanguage('en');
    expect(t('app.statusProject', { name: 'Pneumonia SR' })).toBe('Project: Pneumonia SR');
  });

  test('en に無いキーは ja へフォールバックする', () => {
    // 型上は網羅が強制されるため、実行時にキーを一時的に欠落させて挙動を検証する
    const dict = en as unknown as Record<string, string | undefined>;
    const saved = dict['home.title'];
    delete dict['home.title'];
    registerMessages({ ja: {}, en: { 'home.title': dict['home.title'] } });
    try {
      setUiLanguage('en');
      expect(t('home.title')).toBe(ja['home.title']);
    } finally {
      dict['home.title'] = saved;
      registerMessages({ ja: {}, en: { 'home.title': saved } });
    }
  });

  test('ja にも無い未知キーはキー文字列をそのまま返す（フェイルセーフ）', () => {
    expect(t('nope.nope' as MessageKey)).toBe('nope.nope');
    setUiLanguage('en');
    expect(t('nope.nope' as MessageKey)).toBe('nope.nope');
  });
});

describe('setUiLanguage / onUiLanguageChange', () => {
  test('変化時のみ購読者へ通知し、解除後は呼ばれない', () => {
    const listener = jest.fn();
    const unsubscribe = onUiLanguageChange(listener);
    setUiLanguage('ja'); // 同値 = 通知しない
    expect(listener).not.toHaveBeenCalled();
    setUiLanguage('en');
    expect(listener).toHaveBeenCalledWith('en');
    unsubscribe();
    setUiLanguage('ja');
    expect(listener).toHaveBeenCalledTimes(1);
  });
});

describe('localizeDom', () => {
  test('data-i18n / -placeholder / -title / -aria-label を現在言語で解決する', () => {
    document.body.innerHTML = `
      <p data-i18n="common.cancel">キャンセル</p>
      <input data-i18n-placeholder="popup.createTitleLabel" placeholder="プロジェクトタイトル" />
      <a data-i18n-title="app.openOptionsTitle" data-i18n-aria-label="app.openOptionsTitle"
         title="設定を開く" aria-label="設定を開く">⚙</a>
    `;
    setUiLanguage('en');
    localizeDom(document);
    expect(document.querySelector('p')?.textContent).toBe('Cancel');
    expect(document.querySelector('input')?.getAttribute('placeholder')).toBe('Project title');
    expect(document.querySelector('a')?.getAttribute('title')).toBe('Open settings');
    expect(document.querySelector('a')?.getAttribute('aria-label')).toBe('Open settings');

    // ja へ戻すと元の文言へ戻る（HTML の初期文言 = ja と一致）
    setUiLanguage('ja');
    localizeDom(document);
    expect(document.querySelector('p')?.textContent).toBe('キャンセル');
    expect(document.querySelector('input')?.getAttribute('placeholder')).toBe(
      'プロジェクトタイトル',
    );
  });
});

describe('辞書の分割と登録', () => {
  test('各群の両言語が一致し、群間で重複せず、登録キー数を保つ', () => {
    expect(Object.keys(enPages).sort()).toEqual(Object.keys(jaPages).sort());
    expect(Object.keys(enApp).sort()).toEqual(Object.keys(jaApp).sort());
    expect(Object.keys(jaPages).filter((key) => key in jaApp)).toEqual([]);
    // 必須・削除の説明、boolean の表示、仮エクスポート、要相談、選択肢への変換、単群の確定、裁定を反映した取り込み案内、フルテキスト候補外の案内、キャリブレーションの印、接続確認の待機表示、要相談のトグル・初回案内・件数（issue #425）、要相談の一覧の絞り込み・担当表示（issue #424）、スキーマの CSV 書き出し・読み込み（issue #469）、移行の新しい id（issue #548）、アウトカムの小分けの設定、警告が残っている研究の一覧（issue #625）、整合性チェックの適用の状況（issue #624）、取り込むページの確認、表のデザインの保存の失敗の案内（issue #634）を含む登録キー数。
    expect(Object.keys(ja)).toHaveLength(1707);
    expect(Object.keys(jaPages).length + Object.keys(jaApp).length).toBe(1707);
  });

  test('未登録では app キーをそのまま返し、登録後は両言語の文言を返す', () => {
    jest.isolateModules(() => {
      const i18n: typeof import('../../../../src/lib/i18n') = jest.requireActual('../../../../src/lib/i18n');
      expect(i18n.t('common.cancel')).toBe(jaPages['common.cancel']);
      expect(i18n.t('app.statusProject')).toBe('app.statusProject');
      i18n.setUiLanguage('en');
      expect(i18n.t('common.cancel')).toBe(enPages['common.cancel']);
      expect(i18n.t('app.statusProject')).toBe('app.statusProject');
      i18n.registerMessages({ ja: jaApp, en: enApp });
      expect(i18n.t('app.statusProject', { name: 'test' })).toBe('Project: test');
      i18n.setUiLanguage('ja');
      expect(i18n.t('app.statusProject', { name: 'test' })).toBe('プロジェクト: test');
      expect(i18n.t('common.cancel')).toBe(jaPages['common.cancel']);
    });
  });
});
