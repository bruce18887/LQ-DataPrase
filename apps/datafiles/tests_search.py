from django.contrib.auth import get_user_model
from rest_framework.test import APITestCase

from apps.datafiles.models import DataCombination, DataFile

FILES_URL = '/api/v1/files/'
User = get_user_model()


def make_file(owner, filename='plain.csv', **kwargs):
    defaults = dict(
        file_path=f'/tmp/{filename}',
        file_size=1,
        format_type='CTA8290D',
        product_code='',
    )
    defaults.update(kwargs)
    return DataFile.objects.create(owner=owner, filename=filename, **defaults)


class FileSearchApiTests(APITestCase):
    def setUp(self):
        self.user = User.objects.create_user(username='search_u', password='x')
        self.client.force_authenticate(self.user)

    def search(self, term):
        resp = self.client.get(FILES_URL, {'search': term, 'page_size': 100})
        self.assertEqual(resp.status_code, 200, resp.content)
        return [row['id'] for row in resp.data['results']]

    def test_matches_product_code_column(self):
        target = make_file(self.user, 'plain_a.csv', product_code='XYZ123')
        make_file(self.user, 'plain_b.csv', product_code='QQQ')
        self.assertEqual(self.search('xyz123'), [target.id])

    def test_matches_display_name_column(self):
        target = make_file(self.user, 'plain_a.csv', display_name='我的批次名')
        make_file(self.user, 'plain_b.csv', display_name='另一个批次')
        self.assertEqual(self.search('我的'), [target.id])

    def test_matches_stage_override_column(self):
        # 手填阶段只存在于 stage_override 列：原名/程序名里没有这个 token。
        target = make_file(self.user, 'plain_a.csv', stage_override='QA9')
        make_file(self.user, 'plain_b.csv', stage_override='FT')
        self.assertEqual(self.search('qa9'), [target.id])

    def test_matches_format_type_column(self):
        target = make_file(self.user, 'plain_a.csv', format_type='ETS88')
        make_file(self.user, 'plain_b.csv', format_type='CTA8290D')
        self.assertEqual(self.search('ETS88'), [target.id])

    def test_multi_terms_are_anded_across_fields(self):
        target = make_file(self.user, 'alpha_zeta.csv', format_type='ETS88')
        other = make_file(self.user, 'alpha_only.csv', format_type='CTA8290D')
        self.assertEqual(self.search('alpha ETS88'), [target.id])
        self.assertEqual(self.search('alpha CTA8290D'), [other.id])
        self.assertEqual(self.search('alpha STS8200'), [])

    def test_numeric_term_matches_id(self):
        target = make_file(self.user, 'plain_a.csv')
        make_file(self.user, 'plain_b.csv')
        self.assertIn(target.id, self.search(str(target.id)))
        self.assertEqual(self.search('987654321'), [])

    def test_matches_chinese_manual_tag(self):
        target = make_file(self.user, 'plain_tag.csv', tags=['内部批次'])
        make_file(self.user, 'plain_other.csv', tags=['外部'])
        self.assertEqual(self.search('内部'), [target.id])

    def test_manual_tag_is_substring_matched(self):
        target = make_file(self.user, 'plain_tag.csv', tags=['HotLoop'])
        self.assertEqual(self.search('hot'), [target.id])

    def test_tag_and_text_terms_can_combine(self):
        target = make_file(self.user, 'foo.csv', tags=['内部'])
        make_file(self.user, '内部_other.csv', tags=[])
        self.assertEqual(self.search('内部 foo'), [target.id])

    def test_blank_search_returns_all(self):
        make_file(self.user, 'plain_a.csv')
        make_file(self.user, 'plain_b.csv')
        self.assertEqual(len(self.search('   ')), 2)

    # --- managed tag 口径：对齐 managed_tags_for() 旧语义（无组合不带 ' / '、lab 不带 batch_no） ---

    def test_slash_term_ignores_files_without_combination(self):
        make_file(self.user, 'plain_a.csv')
        make_file(self.user, 'plain_b.csv')
        self.assertEqual(self.search('/'), [])

    def test_lab_combination_does_not_expose_batch_no_in_managed_tag(self):
        combination = DataCombination.objects.create(
            owner=self.user, name='LAB', kind='lab',
        )
        make_file(self.user, 'lab_lot.csv', combination=combination, batch_no='BE01-1')
        self.assertEqual(self.search('LAB / BE01-1'), [])

    def test_batch_combination_managed_tag_keeps_name_and_batch_no(self):
        combination = DataCombination.objects.create(
            owner=self.user, name='LOT', kind='batch', batch_name='LOT',
        )
        target = make_file(
            self.user, 'batch_lot.csv', combination=combination, batch_no='BE01-1',
        )
        self.assertEqual(self.search('LOT / BE01-1'), [target.id])
