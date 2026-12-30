// 游戏页的鲸鱼娘主角精灵（FullScreenMario 宿主用）。
//
// 不是手绘：直接把 `skin/catalog.ts` 里现成的动作帧当参考图——待机 `daiji-huxi-xiuxian`
// 第 0 帧、奔跑 `yuandi-zuozhuan-benpao` 第 0/3/6 帧（原画朝左，这里镜像成朝右）、
// 跳跃 `gongzuozhuangtai-queyue-qingzhu` 第 16 帧、下蹲 `yuandi-zhongli-xiadun-yasuo`
// 第 30 帧、倒地 `yuandi-shuai-dao-pa-di` 第 17 帧——按原图面积平均重采样到
// **原版马里奥的屏幕盒子**（画面 1 像素 = 1 CSS px），再吸附到原画最常用的 32 个颜色上：
//   小形态 24×32（原版小马里奥 16×16 NES px ×2 = 32×32 CSS，脚底对齐）
//   大形态 48×64（原版大马里奥 16×32 NES px ×2 = 32×64 CSS，脚底对齐；奔跑帧多出来的
//     58 px 宽是向后飘的头发/尾巴，身体仍按原画中线对齐）
//   下蹲 48×44（原版蹲下 11 units × 4 = 44 CSS）
//   倒地 32×32（死亡时 FSM 会缩回小盒子）
// 精灵全部朝右（和原版马里奥素材同向）；朝左由宿主按 Player.flipHoriz 镜像。
// 火焰形态只换一套调色板（蓝发/蓝裙转红橙，白围裙与肤色保留），跑跳帧与普通形态共用像素。
// 生成源图与处理脚本不进仓库，这里只留最终像素行。

import type { Sprite } from '../skin/model.ts';

export type MarioHeroSize = 'small' | 'big';
export type MarioHeroPose = 'idle' | 'run1' | 'run2' | 'run3' | 'jump' | 'crouch' | 'dead';
export type MarioHeroLook = 'normal' | 'fire';

export interface MarioHeroFrame {
  size: MarioHeroSize;
  pose: MarioHeroPose;
  look: MarioHeroLook;
  sprite: Sprite;
  palette: string[];
}

/** 每个像素字符对应的调色板下标：第 0 个字符 '.' 是透明，第 n 个字符就是下标 n。 */
const ROLES = '.123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** 普通形态：原画（待机/奔跑/跳跃/下蹲/倒地帧）最常用的 32 个颜色，原位保留。 */
const NORMAL_INKS = [
  '#485d94', // 1
  '#41558e', // 2
  '#4b5d91', // 3
  '#495a8f', // 4
  '#4a6096', // 5
  '#3d5387', // 6
  '#4b6499', // 7
  '#445991', // 8
  '#2a2f4d', // 9
  '#2f3659', // 10
  '#394c81', // 11
  '#6a82bb', // 12
  '#506b9b', // 13
  '#353e64', // 14
  '#2f4274', // 15
  '#33477a', // 16
  '#363b5c', // 17
  '#546499', // 18
  '#42527f', // 19
  '#465683', // 20
  '#566aa3', // 21
  '#2e3e6e', // 22
  '#242e56', // 23
  '#53608d', // 24
  '#6078ab', // 25
  '#e8dfe2', // 26
  '#f0d9d1', // 27
  '#524c5e', // 28
  '#333650', // 29
  '#44568e', // 30
  '#5a78b1', // 31
  '#1f2951', // 32
];

/** 火焰形态：同一份色板，蓝/紫相换成红橙（白围裙、肤色、灰白不动）。 */
const FIRE_INKS = [
  '#df7a38', // 1
  '#e46b24', // 2
  '#d97b3f', // 3
  '#d97739', // 4
  '#df7e3e', // 5
  '#e1611a', // 6
  '#e08141', // 7
  '#e2722d', // 8
  '#80361e', // 9
  '#933e1f', // 10
  '#d85916', // 11
  '#f0b87f', // 12
  '#dc894d', // 13
  '#a44923', // 14
  '#c7450c', // 15
  '#d04d0f', // 16
  '#94492b', // 17
  '#d68b56', // 18
  '#cd632a', // 19
  '#d16a2f', // 20
  '#dd955d', // 21
  '#bc420e', // 22
  '#962e0b', // 23
  '#cc8150', // 24
  '#e0a46f', // 25
  '#e8dfe2', // 26
  '#f0d9d1', // 27
  '#524c5e', // 28
  '#864027', // 29
  '#df702c', // 30
  '#e9a366', // 31
  '#912505', // 32
];

export const NORMAL_PALETTE: string[] = ['', ...NORMAL_INKS];
export const FIRE_PALETTE: string[] = ['', ...FIRE_INKS];

interface PoseSet {
  idle: string[];
  run1: string[];
  run2: string[];
  run3: string[];
  jump: string[];
  crouch?: string[];
  dead: string[];
}

const BIG_ROWS: PoseSet = {
  idle: [
    '................................................',
    '................................................',
    '................................................',
    '................................................',
    '.................HHSK...........................',
    '...............TT..OIJ..........................',
    '.............SEH.....SS.........................',
    '.............ES...PCPSSPRRRRP...................',
    '............EJ..PRRQRCCRRQQQRP..................',
    '............SJ.SRQQQQRQRQQRQRCOOO...............',
    '............SOPCQQRCCOPOPPCQRRRRRCO.............',
    '...........CRRRRCOSEANNAEEESOCRQQRRS............',
    '..........PRRQROGJU22GB6K446GEORRQRS9...........',
    '..........CRROJ6UBMNGUUANM68U2BHCQRCCP..........',
    '........OCRROJ82GMFB28866FA6888BEPRQQRS.........',
    '.......ORQROK88BFUU28181182M68886ACQQQO9........',
    '.......CQRO3782B8U6811111182G8117BECRQCET.......',
    '.......CQP1V78288U88811188882285VDGSRRPJH.......',
    '.......CCJVCL28UU28881188888UU8PLP6APRROJG......',
    '......PCJ1VL22V1628V7818828V726511UFHQQRJE......',
    '......RPJ882B7L167LCCLL776ULL2688886ACRRKJ......',
    '......CJ888U6882B5DCVLL8862UU8661888NOQCJKG.....',
    '......JUU882688U681D51183GU8U8UB8118ESRCB2G.....',
    '......GU8886288GG88U8151OKK188868818BHCCGBG.....',
    '.....T6281868U2JK31115513OOUU8868186LPIOP7J.....',
    '.....JG2888688GPO3515757KPCJK4428816DVIOLDJ.....',
    '.....GM2818284ORPO777ID7KRRCO3368882UDMWGBG.....',
    '....EEMU81123ORRCO5IIIIIORRRCO3J1188MBFN6GN.....',
    '....HNF288163ORRRO4IIIIICRRRROOJ3118BMAAAAAT....',
    '...TANG6U11JJ9999HJOPIOOCT99WW9E75186NANEEEET...',
    '..T9AAG6815J9SSEK9SOOIICRSEIEHT9OI1U6KPPKJJEH9..',
    'TEEIJI6B815O9COMBEPPCOIPQSMGFSCTOI186JQQQRRCCOK.',
    '.OCCCPOM611ISRO6B3CQRRRRQO527OROI5386EOCQRRRCCS.',
    '.....PSAG81ISRCCCCRRRRRRQCCCCCRO73366AAAKKTS....',
    '......SAAU45OPRCRRRRRRRRRRRRRRPI334FGNMFMMNA....',
    '......TWWB45JSCRRRRRRRRRRRRRROOK346MFNM6GGEHS...',
    '......TANMMKOHPRRRRRRRRRRRRRRCSO4JMENMF6BGF.S...',
    '......TTAMNMFMESOCRRRRRRRRCOSEJJMMBGNMG62BF..S..',
    '......9.HMM626GMFESSHSOPOT9EOEAM611FMGG622M..T..',
    '.....9.FBBMG7D8AFORO9TSST9SCROE6D78MM6B62UJH.TH.',
    '.....TEJ66GM6LLMAORP9WS99TCRS9JLV6FFGU66226JETT.',
    '....HM6622BF5VDMWORCTSCSTORRS9KVVFGFB226822GBA..',
    '....E6OB88F2VDMWNHCRCRRCCRRO9AE1V8FG6118881GAGJ.',
    '...GJGKK12BGFGNNNACPSSSSSCRH9NNNFGGBB1118851.EKG',
    '...JKEG55B66BMNWWASO99999CSWANNNNGB66177757DS.O4',
    '...KJS8D5686MWANWTPRRRCCRRCS99ANANB6667DLL7DS.S3',
    '...KB.7L717JN9NAHRRRQQQQQRRRH9AA99E2UB8LLLL8S.KO',
    '..SJKO7VLD7OTTT9CRQQQQQQQQQROWAAHTH886MFPVVDJLIK',
    '.SS.GLLVVL3CP99SRQQQQRRQQQQRRW9TSCCJ4MGMLVVVVLK.',
    '..PDLVVVVVDCROWSRQQQCPCQRQQRC9WSCRROFB422VVVK...',
    '..OPCVVCVVVOS9NPQRQQCCVCPQRRC9AHSRCJM5VL6VVVS...',
    '...SOKDVVVV3AANHCRQQRCPLCQRRSAAA99K8FLVVG5VVD..S',
    '.....OVVVVVGANAHPQRRQRCCRRRCHAAAATJ5FDVV4U67LLOS',
    '....OPVPKOIHSTSSSSPRRRQRRCSTSSSTSSHEA6VVVV7BHH..',
    '..........THHHSTSTTOSPCSSSTSSSSTSSTWAB1VVVD2H...',
    '..........SS9T99TSSHTSSSSSST9W999TSHNGGJ5D3J....',
    '.........PRRPSSS9THHSSSSSSTTTSSSOCRROS...T......',
    '.........PCRRRCCCSSTTTTTTSSOPCCRRRRCO...........',
    '..........SOCRRRRRRRCCRRCRRRRRRRRCCS............',
    '............SOOCCCRRRRRRRRRRCCPCC...............',
    '................SPCPPSPPSPPCPS..................',
    '.................OPPOS..SPOCO...................',
    '.................99EAW..9KS99...................',
    '.........................99.....................',
  ],
  run1: [
    '..................................SSSEHH..................',
    '..................................KJSHHHSS................',
    '.................................EJT.....SS...............',
    '..............................CCPSS.......SS..............',
    '.............................PRRRCOR.......SH.............',
    '............................SCRQQRRRCP.....SS.............',
    '.....................TEEEJJJORRRRQCCPCPS...SS.............',
    '...................EEK48UKJGORQRCSSCPOOP..................',
    '.................TGK3318UKOCRRRCTSRCTHJJESH...............',
    '................TG84841U2JRRQQCHSRQCEKKKGGOE..............',
    '...............HJ3844434BPQRQQSHCQRJJKKJNMKJE.............',
    '..............TKPL344443BCQRRPTPCOKKKKKMB4UUKE............',
    '.............TGLCP348414JORQRSSQOE4UUK668U8864S...........',
    '.............HICCCL4811U4HCRPTPRCJ48UU6UU848U8KG..........',
    '............AKLPDL577834KCQQSTCQCJI388888888887IE.........',
    '............E4151515181KOQQRTSRROKI75267788U85LP4T........',
    '............J8118811811KPQRC9CPSJKK31G2LP188DLPPPS........',
    '...........EK8318111111UJCRPTCPJKKU4UB4D7U227LLPP4M.......',
    '...........E41111111115UGOQOSRCKKU42B643826B3515L3E.......',
    '...........F314188118116BCRSSROJ4UU46U1444JG355884J.......',
    '...........J484181111816VPPTKPK2U484U8444KOJK51118JH......',
    '..........TB411811111856VDOOOLV4444U44K44JCO453318KS......',
    '..........9J48818818884GDKEHBLV644U4U443KORCOI75414E......',
    '..........9J4U81888886MNJJWWGU761188K31OORRCOLI7I1KG......',
    '..........9G48411484BNAMMANNF2M2131423OSRRRCOLL775KJ......',
    '..........T2884444KGNANAAAAAAMF43114JOOSOPCCOLLII4BJ......',
    '.........SE16614JFEEEEJGEEGFMM6333IUJOS99WW9SILILEES......',
    '.........HJ6BU14BJPCCCCCCCCCIG31355OPRPPRSSOOIPIIES.......',
    '.......HSJBG24444KJOCQQQQQRCEK3333IORQRRQSHPOIKOSSS.......',
    '.THTTTHSEAMB888884KGEOJCCPOTN4133OIORQQQQOSOPCOS.T........',
    'SHHH....NM6U888188U6FAANAHHTEK643OIOCQRQQCCRQQP...........',
    '4JJJHHHEGK888888U81146BGMMEKSJB43OOOCQRRRRRRQQR...........',
    'J.GEJ4KU44U88U866881884BFMEEEJF3343JORRRRRRRRRQC..........',
    '..OK4488488882BB6U18888GGFFMEJG4534CCCRRRRRRRRQO..........',
    '.KI751441881UBFB1811182GFGFFFGWB433PRRRRRRRRRQC...........',
    'SLL788115118BF6111811U6GGGGGFEAEGJOSRRRRRRRRRPS...........',
    'DPL77D77752B6851111886GGBGGGKO9AU7IKOSSOOOSSS.............',
    'PPPDLLD7I717757755518MGGGGFNPCSPB6DPDMFJJGT...............',
    'PPPLLLLLLDD7777757556FBBGNW9CSPKNWNGIGNJKJ................',
    'PVVPLPPPLLDDDDD77775G6BFFWWWPPO9AAANBFN6JO................',
    'VCVPVPPPPLDLLDLLDD76BBJCOTW9SPTAHAAANWNJSOP...............',
    'PCCPPPPPPLLLLLLLLL1G6JCQQRS9OH9AAAAAN9HORQRP..............',
    'CCCCVVVVPPVLLVLLL7G6UJCQQRRSOH9NEAAAAHEHRRRC..............',
    'CCCCVCVCVLLVVPL1BB26JJRQRCSSCRCJAAAAHHSSRRQC..............',
    'CCPPCCPPL7VVV1222U2KCCCPSTW99SPCSTEEEHSSCRRC..............',
    'OO4PVVV525VV81751USCP99999ANTT99CSHHHHSTCOS...............',
    'S.KOCP3G68VPU771JET999AAAAANAA9HRCPT99TTO.................',
    '...SPPOOJ1PPU4OGASJT9TA9NAAAAA9SRRRCPOST..................',
    '...O6DOSJKJOJSKTTSSSHTA9NAAAHAA9PRQQCCLK..................',
    '...S5LDOJKSO.SRRSTSSSSAA9AAAHAANSQRQQCLPO.................',
    'OOO6VVVPKS...SRQRPTHHEHTAATAAAAA9HCQRQRRRC................',
    'LVVVVCVLOE...TSRQROT9HSHHHAAAAAA9HSCPRRRRCO...............',
    'VCCCCCL7JMAT999ORRQCS9TSSHSHHSTHOSSSTSHTSTT...............',
    'LCCCCV7UBMNANN99SCQRCS9SSSSSSOSTOTSSTSSTTTT...............',
    'ODPPDDKEGMNAANA99SRRRRPTTSSSSSHST99TT9SORCRP..............',
    '.SSSHESSSSKOJJJOOCPCRRRCOSSTTTTHHSSSSCRRRRCC..............',
    '..........SPCCCCCCCCPRRRRRCCCCPCCPCCRRRCPPPO..............',
    '............SSPPPCPPOSSPCRRRRRRRRRRRRCPPCOS...............',
    '.......................SSPPCRRCCRCSPOSS...................',
    '........................PRRCCCSTSS........................',
    '........................SRRRCOSTS.........................',
    '........................TSSSOS............................',
    '........................TTTTTT............................',
    '...........................99.............................',
  ],
  run2: [
    '..........................................................',
    '..........................................................',
    '...................................SSHHHT.................',
    '..................................JKJ..EHSS...............',
    '.................................HJ......SSH..............',
    '...............................S.SS.......SSS.............',
    '.............................CRRPSS........SS.............',
    '............................CRQQRPPC........T.............',
    '......................9THEEHRRQQQRCCPS....................',
    '...................THSJJ4UKSRQRCCSCCCCO...................',
    '.................THJK4844JKORRROTCCSJKJHHT................',
    '................TEK33118KCQQQROHCQCFKK42JJT...............',
    '...............TJ484188KKQQQQPHOQRIJUKKMFUET..............',
    '..............TOI344444UPQQRRSKRCPJUUUFFU84JH.............',
    '.............AJPP544444UOQQROTCCEJKKU6GU8184KH............',
    '............TJLCCD811884JRQRHSRPJK4UU6U888888KH...........',
    '............HKPPCL17388UORQP9PQCJL3U828881888LKH..........',
    '...........HB4L57557111KRQQSSCRPKPI5U25581U88PPJT.........',
    '...........934811181181ORRRHOCOK3355B6PP58877CCLE.........',
    '...........E51185181181ORRCTCOG44344BULL18UDDPPCUS........',
    '..........AJ81811111111JORPTCCJ4U48B633U8663115L5E........',
    '..........NJ88118111118JOROSQCJ4444BU3444GJ311111JE.......',
    '..........MJ8118518511BLCPSOCJKUU8UU8434UOOK115184M.......',
    '..........HK1188111111BVCIOOPV4484UU4433JCPK151114G.......',
    '..........H4114441134JM57ESKVVU444UU343KOQCK755512J.......',
    '..........H41144351UGANFJWWF7L6331UJ34OOCRRKD7I55UKT......',
    '..........H48188BEEAAAAEENNG4MK335363OSCRRCSIILIIBKT......',
    '..........E16836JOSJEEAAAAEMMM43553KIOSCCRRPOILLIEJT......',
    '.........EK6641UKICRCCCKJKEAA6333IOJOS9999SRKILIOKSS......',
    '......SSSKJG81444JJCQQQQRRRJF4433IOOROCRSOOROPIOKOS.......',
    '.SSHHSSSEGM641888UFEOPRQRRCEBU333IOCQRRQJSRROOSKSST.......',
    'JJE....9NF688188886BMNESHETEJ4333IIORRRRIKRRCSOS..........',
    'KSJKJSEEJU4888118888KGMAMMHCSU4333OOCRRQCCRQQS............',
    '..AEKO433488112688U18UKMMMJRSJJO43OOOCRRRRRRQRS...........',
    '.SOO4118418888B688818U6FFMHROJF333OOPORRRRRRRQC...........',
    'KLL5413111116FG811118U6FGFESKJJJ34OORRRRRRRRRRO...........',
    'ILL11D75758BFG81518186GGGFFGEGHMJKOSRRRRRRRRRC............',
    'PPDDLD7778B611881181UGFBGGGGFAEMJB4OSRRRRRRRP.............',
    'PPLLLDDDD77757515518FFBGGGBJOHSOJ5LDKSOOOOOS..............',
    'CPVLLPLLLDDD57755516MBBFBBGOCPOO9J4LVJMBBS................',
    'CCPPVPPPLPLIDD77778FBBGJJEWOPCT99TPKPOB33.................',
    'VVVCCVVVPPLLDLDDD7BB6BJEHW9OCSAHA9OJPEOD4.................',
    'CVCCCCPVPVPLLLLLD6G6JKRRCTWSOAEAAA9OSTOOISS...............',
    'CCCCCCCCVLVPVPPLBB26KOQQQRTOHAEEAA9SSSSOO.................',
    'CPCCCCPL7LVVL1BGUJJJSCQQRCPCS9EENNTHTPCCP.................',
    'OOCCCCL17CV78U88KJCRCCQRCSSCROEEAHTSHPRRC.................',
    '.HOCCOGM8CLU7535KHTT9HST9999HEEEHHTHTPRRC.................',
    '..KPCGJEKCP1453GHSTATAAAAA9T999EHHTHTPRRC.................',
    '...SDKKJEKDKKOA9SSHHTANAAAAAAN9HTTTT9COO..................',
    '...JDDDIESSOOPCOTSSSHHAAAEMEAA9SPPPOEUKO..................',
    '..SJVCCLJSS.SCQROTSSSAANAEMEHAASQRQRCCCRCO................',
    'SDVVCVV3ST..SSCRRPTSSSHTAAEHAAAASORRRQRRCP................',
    'OVVCVVDBGTT999SRRRCHHSSSHEAHHAAAHTSSSPSSSST...............',
    '7LVCVV4FFEEEAA9TRQRCS9SSHHAHEHTSSSOHSSSSTSS...............',
    '4LVPDJSSSKANAAN9SRRRCTTSSSSHOSHSOTSSSTTPCRRC..............',
    'SSSTT....ICPKSJOOOPRQROTHSSSSHHTT9TTTSRRRCCPS.............',
    '..........SPCCCRRCCCRRRCOSTTTTTTTTSSPRRCPCCO..............',
    '............SPCRRCCSSPCRRRCCPOOPCORRRRCCCP................',
    '..............SPPOST9TPCRRRRRRRRRRRRCPPPP.................',
    '...................99SCRCCCRRRCRRPOOOOS...................',
    '...................T9SSPCCRPPCCCCOS.......................',
    '............................CRRROS........................',
    '............................TTSSSST.......................',
    '............................T999999.......................',
  ],
  run3: [
    '..........................................................',
    '...................................JSSSSH.................',
    '..................................GKJ..HESS...............',
    '.................................HKE.....SSH..............',
    '..............................SS.SS.......SSS.............',
    '.............................CRRPSS........SS.............',
    '...........................TCRRQRPCPS.......H.............',
    '......................TTEEESRRQQQRCCPO....................',
    '....................HSJK34USRQRRROCCCCO...................',
    '..................HJ43444JKPRRQOTCCSEJJHHT................',
    '................TEK51138KCRRRROTCQCG4K3KJJH...............',
    '...............HJ4841484JRRQQCHORRLJUKKMM6ET..............',
    '..............HOD543444KPQQRRSSRRPJUUUFFU84JH.............',
    '.............HJPC541311UPQQROTCCEJUUU6G28184KH............',
    '............TGLCCD811813SRQRSEROJ44UUB2U88888KH...........',
    '............HKCPCL173114KRQPTPQCJL4U828888888DKH..........',
    '...........TG4L5755D135KCQQSSRRCKP55421588888PPJT.........',
    '...........T44811181181ORQRHSCPK43I1B2PP58UDDCCIH.........',
    '...........H51181181115KRRCTCOE4U88UB8LL188LLPCPJS........',
    '..........HE81111111111JORCTCCJU44866348866311DP1S........',
    '..........HJ81111111118JOROSQCJ8441B83444GJ381811J........',
    '..........EK8118518511BLPISSCJKUU8828414KOO411518KM.......',
    '..........FK8188111113BVCLOOPV2244UU4433JCIK151114F.......',
    '..........MK1144111334FDDJS4VVJ444U4333KOQCK555558J.......',
    '..........H411185113JANB4WWBDLJ4412U33OOCRRKD7I758K.......',
    '..........HK848832BMAEAEMNNB3M6181243OSRRRCOILII7BK.......',
    '..........E4244UEEAEEEEEEAEMMMU157KOOOSCCRROOLLLIAJS......',
    '.........TJ1634UJPCCPIPEEEANAK335IJJOS9WW9SROILIOSS.......',
    '........HJJGU188KJORQQQQRCCOJ4153ISPRSCRSSSROPIOK.S.......',
    '.SSSTHSSJGMB418444FOCCQQQQCG4435OIORRRRQJSRROOESH.T.......',
    'ESTS..TENMB881888U6FAAOCOOTM4433OIORRRRQOJRRCSSS..........',
    'JJJJJEEEEK88118882866FANAATGKU43IIORRRRQCCRQRS............',
    '..AEK344448811888U8146KMMMSJJ635OIOCRRRRRRRRRCS...........',
    '.SJK411841888866U881886FFFHSSB33OOOORRRRRRRRRQP...........',
    'SOI5188884418BF281188U6FFFMHJJ43OKCPPRRRRRRRRRO...........',
    'OLL11758115UGF68118146BFGFGEENJ3OKCQRRRRRRRRRP............',
    'LLL5DD75516G688111814GGGGFGEEAG66OORRRRRRQQRP.............',
    'PPLLLD77755I55515113BMBGFGBJJKM521SPOSOPPPOS..............',
    'PPPLDLLLLDD75551511UMGBGBBGOPEN6LVOOOSFGFT................',
    'PCPLPPPLLLLDD777753GGGGBBGESH9AN4LLJTTK3JS................',
    'VPPVPPVPPLLLDDD7D72GBGBEFATHAAANPLPO9TOKS.................',
    'CVCCVCPVVVLLLLDDD5GJJORRK9TTAAHNOP3HHHOJSS................',
    'CCCCCCCCVVLPLLLL7BBJJPQQCTHTAAAASCPPCS9TORR...............',
    'CCCCCCCVLLVPPL1666JBECQROTTHHT9THRSSOTTSCRRR..............',
    'POPCCCL57PCP6B624JPCPCRCSHHHHT9SSCT9999TOCRRO.............',
    'SSPCCLKF6PP655154JOOSSST9S9SOOSORROST99TOCRR..............',
    '..OCCGGMGPL47716HH9TTTAA9TOCRCCORQQQO99TSCPS..............',
    '...KC746MOPK67GASSTTAAAH9SCRRQQRRQQQC999T.................',
    '...HJ3DDBHSSOOPSTSSSHAAAATORRQCPRQQRCIJO..................',
    'SSSS7VVV5E..ORQRSTSSSHAAAHASSS9SQRQRCCCRP.................',
    'EODVVVVLKS...CRRROTSSHHAAHHHAAATPCRRRRRRCC................',
    'K7VCCVL4BH9TTTORRROHSSHEHEEAAAAATSPOOPSOTTT...............',
    '5DVCVVD6BEAAA9TPRQRPTTSSEHAHHAASSSSTSSSTTS9S..............',
    'KODD7KJFGFMMMANWSRRRP9HSHSSTKSTSOTOSTTTOCRRPS.............',
    '..SSS...SOJMAMNW9OCRRCTHSSSSSTSTT9TT9SCRRRCCO.............',
    '.........SPPPOOPCCPRRRROSHSSSTTTTTSSPRQCCCCO..............',
    '...........OCCRRCCCPCCRRRCOSSSSSOSCCRRRCCCO...............',
    '.............SPCCCCCCOORRRRRRRRRQRRRCPPCPO................',
    '...............SSOOPOS9SPCCRRRRRRCOOSOOS..................',
    '.....................STSSCOSPPPCPS........................',
    '......................TTS..OCRRCO.........................',
    '...........................SSOOSOS........................',
    '...........................T99TSTT........................',
    '...............................T9.........................',
  ],
  jump: [
    '....................SSSSO.......................',
    '...................SSSSSS.......................',
    '..................SSSOCCPS..CCCP................',
    '................SEOOPRRRRCCRRRRRR...............',
    '................SSPCRQRRRRRRQRRRRP..............',
    '..............CPSPCCCPPPOKOOPPCRRRCCC...........',
    '............RRCROOOJKKJBGGGKJGSPCRRRRC..........',
    '............RCCCOSK3BMMG64JFG22BJCRRQQC.........',
    '...........CCRCSKKUGFBU2UU6GABU22JPRRQCS........',
    '..........RCROK182G6UU1881116MB88UBKRQRCP.......',
    '........Q.CCP3L822U8U811811882G8888GKRRRRP......',
    '........Q.PKIPPU8UUU28118881U8868877EPRRQCS.....',
    '.........PPKLLL2D1628118284U888281LV6GCRQCO.....',
    '.........OK41826L7687PL515125D7287LV7FKQROKK....',
    '........HG8181B11865LVCLPI721PPU61751GHCQC4J....',
    '.......OE8U816611828LVLI713685D8B88UUKNCQRPJK...',
    '.......EJU881BU81BU55711144G8888BU888UEORRCJJ...',
    '.......EF2U18688UK451153114JUU4866818UMSRRPUK...',
    '......SHGUU8868UJOKI535511KOJ488221884FECCJUKS..',
    '.....OHEK281181KCCOIIO7I77OCJK8U681886GSCCKUKJ..',
    '.....STE441585OPRROIOIDIDIPRCO34288116CVCPO5JJ..',
    '.....HHE411381KRRRPIIIIIDOCRRO336U1112CVPOPPJJ..',
    '.....HWG1835UKCQRRCOKIPILORRRCOO68518UP5AHD7JJ..',
    '.....TNJ443IJPRCCCROKILIORRRRRPOJ4311668NM1MJS..',
    '.....TM6811IKPSTSSSPOOPIPRSTTSPOJ33116MFAAUMES..',
    '....WAF46157OSPRRRRRPCOPOCOPS99PKI354UMAMMAMNS..',
    '...T9HKOFK35IORRRRRRRRRRRRRRRRPSOOIUUKGGMMMMN...',
    '...TSCCOEJOO3OPRRRRRRRRRRRRRRRROOO4UKGPCIMAMES..',
    '..SPCRCOTCRCPJPRRRRRRRRCRRRRRRCOI3KKOOPQRCOBEH..',
    '...OOSPSORCROHRRRRRRCCRRCRRRROOOOEOCRRPIRQQPJES.',
    '.......SCRCPSSSRRRRRRRRRRRRRCOSKEHORCRRTORRRCIH.',
    '.......TOCCTSTTTPRRRRRRRRRRRRCSHASHCCCRAMGEPCPOH',
    '.......SOSSTHTT99TSCRRRRRRRRRST9TEESCCSMBGFETS..',
    '......TOOATHTTTATTORSSSOPSSCS9T9THETSPEF66GEOO..',
    '......9OJBG999TTTSCCTTOSHTOC9TT9TTAHWHMG62GSOS..',
    '.....STJJJ6GA99A9ORO99S9THCRTT9AAA9NAGGB2UBSPSC.',
    '.....HMU6666BOJNNSRCTOCHSPRP9A999NMFMB6BU86SPSO.',
    '.....S626266B53MNKRCCCCCCRCH99AAEFGGG266UU4EPSS.',
    '.....KJBKU26BGGFGSCSTHHSSRPH99HKJMGB6822884KJHS.',
    '....SOMM4882666B6EPSTTTTSCTTTHEJ6MG68818112OJ9O.',
    '....SOOBI7UU8UUUBSRRCCCCCROSHAFFGB661555551MJAO.',
    '....SKKKDD87513JCCRRQRQQRRCCOEGGB6628775575MBJS.',
    '....OJG4DLDL75JORRRQQQQQRRRC9AKJ6228877777IMGKS.',
    '....OSODDVVLLBHRRQQQQRQQQQRRH9SCC388U77I7D7GKJK.',
    '...OCP4LVVVV5AORRQQCCCQQQQRCHAAOCO172DLDL7UPOKS.',
    '...OOOPPVVVLFAPRRQQCCPCCRRRC9AHHPO571LVLLL4LOKO.',
    '...ICCPPPCPJAETRRRRCCPPCRRROAAAEHKDL7LVVVVLPKO..',
    '....OPOOPCLEAE9CRRRRCCCRRRCTAEAAAFDLDLVVVVDIO...',
    '.....PPOPPJHTHTSPRRRRCRRCCSHHHHAAAODVVVVLVKC....',
    '.....PIPPKTHTSTOSPCCCCPCOSSSSTHHHSJDVVVLDPOO....',
    '......OKOS999T9SSSSSSOOOSSSHHTTHHTTIVVV5UPPPO...',
    '........POT9999TSSSSOSSSST9999TST99ELVV5CPOOS...',
    '.........PCOSSSSTTTSSSHHT9TSSH9THHSTOPCPP.......',
    '.........RRRRCCCOSH999TSSOSOOPPOCCRPOOOOO.......',
    '.........PCCRRRRRRCPPCCCCRCRCRRCRRROOOSSSS......',
    '...........SSOCRCCCCCRRCRRCRCRRCPCSPPEOJJET.....',
    '..............OOSSPCPPOSCCCCSSOSSSKPKDPDOS......',
    '..................OPCPT9PCCCT9OSTANF3PVDJO......',
    '...................STS99.SOS9SSSEEFJIVVEJ.......',
    '....................T9T...T99....SSUDVPJJ.......',
    '..................................SJDVD4E.......',
    '...................................SOP76E.......',
    '....................................JK6BH.......',
    '......................................EAHT......',
  ],
  crouch: [
    '................................................',
    '................................................',
    '................................................',
    '................................................',
    '................SEKJ............................',
    '..............99H.OJE...........................',
    '.............T9.....H...........................',
    '............EJ..RRQRSSRRQRCO....................',
    '...........EJSSRRRQQRQQQQQQCSSS.................',
    '...........JKPCRQRRRCCCRCRQRRRROTT..............',
    '..........POPQRRCOH9NNAEHKORRQQQOEE.............',
    '..........CRCRPKJ26GB6642BFEORQQCIJE............',
    '.........ORQCKU4BMMU86MM6882GSCRQRCKEA..........',
    '........PRRCJ48GMB61182BM6888FHCQQQPBH..........',
    '.......ORQPK13BB481555154G28U4JECRQCBJE.........',
    '.......RQP3P1U61885551155868UPDGSRQPJUGT........',
    '.......CCOCP48118515311111427PPUMOQRCKKE........',
    '......OCKLPPUL1817D11548IL1U5I51BERRRK1G........',
    '......CI4I111V127LPLLI165L5628112ACRCK8UH.......',
    '......OK181BU1887PCLL5868U4UB4411EORPJ81H.......',
    '......J3188681UU1ID5154G4814B1488GERCK28E.......',
    '.....HK811U681GJ851551OKK11U68116VPPOC71JE......',
    '.....JU418U288JK577557KCO8132U41UDPKSD51JE......',
    '....HJF148883JCOO7DIIISCCJ452833125MWJMFJE......',
    '....KEB48188OORPOIIOIOORRCOO3U531FBMMMMMAE......',
    '....ENBU814KORRCOOIOIOPQRRCOKKI116AAAMMANT......',
    '...TEN6U13UKPRRCOKIOOOCCOOPOSOO18UEJOGJGGEAT....',
    '.HHJGK6U313E99W9TOOOOPC9HTW9TOO184GCQQQQQCCO....',
    '.SOCLPK633OTSSFOEPCOOPRTKGHCSOO182EOCRRCCPS.....',
    '...OOSEM11ISCPBFKRRRRRRJ4UERPI33UJKHAMGMMA......',
    '......TAU43OCRPCCRRRRRQCCCCROO44BGPSFBBBMAE.....',
    '......S9G41OORCRRRRRRRRRRRROOOO4FGJEM6UUBA.T....',
    '......TTEB2OHORRRRRRRRRRRRRPOO46EAMGF2882GHT9...',
    '......TJJMGBFESCRRRRRRRRRCSTJBG66NGBB618UJEAEE..',
    '.....HGJ4BU86GAE9HPOSSSTTS9TNB774MB6UB81BMBAE4K.',
    '....GJKB55B7L6FENWSO9SS9TT9AGLL5ENF6184UM4IJHJOK',
    '....4KE3I8B5VDMAHHHSSOPTTTHEIVDANWWG557G6VVIJ.SK',
    '....KKOLL6UVV8HTSCCSSSSOCSHH3VLAAAAA27DB5VCL45OS',
    '....JJ5PVLD2BM9TCRRCSRPRRROTHPDJHT9HEJ7B8VCLUKKS',
    '..SO4DPCCPV1KEHSCRRCOSOQRRCSPRPTSSTSS9AM2LVCVDJE',
    '...ODPCCVPVOJSPCSOS9OCSOCOTSRCRCTSHTSOEMB4PVVL1F',
    '....HODOKJKORRCCT999HRRO9WWTRCRRCOOPRROEHHSODOKE',
    '...........SPPSO9999TSOS999TCPOORRRCPC......T...',
    '..................T......T9.....................',
  ],
  dead: [
    '................................',
    '................................',
    '................................',
    '................................',
    '................................',
    '................................',
    '................................',
    '................................',
    '................................',
    '................................',
    '................................',
    '................................',
    '........HJJJJJH.................',
    '..HKJCRRCKKUU3LJ................',
    '.S.CCCCCRRROU1PDJ...............',
    'J..CCOOCOCRC85113J..............',
    'S.CPG6UPPPORCU4114E.............',
    '..K6BGU83CCORK1111J.............',
    '.EBU1183LUOCCP43334E............',
    '.J2111L8814POOJB448JS...........',
    '.L1LI451631D4AEEEJU6ESS.........',
    '.I1P74K3341UFEOCCK6U6GJSE.......',
    'J56555COO433BOCPJU6B285JKK......',
    'J86OIICRCOI3KCSFJU335D7DSO......',
    'SB6OLIRRRRO34CSKBGEAAM5LLO......',
    'SKUJOORROOOOJSOHPHAAAAADPOS.....',
    'SG2BSORRRCO4ETAACAAAAASSPLI.....',
    'SSG2ERRRRRK1AAASCAHAASSOPJ......',
    '..SSFKCCS9KJ9AHPSHHSSHORS..J7E..',
    '....JUHSS9HEHAHSCCCPPCCOEAHDCK..',
    '...KKK.RRSSCOTSPCRCTSSOCPJFUVV5E',
    '..........PRRO...PS9........JOS.',
  ],
};

const SMALL_ROWS: PoseSet = {
  idle: [
    '........................',
    '........................',
    '........TSK.............',
    '......SE..SSRC..........',
    '......E.RQRRQQRO........',
    '......CRRPKJOPCRRC......',
    '.....RROJGBBGUBORRO.....',
    '....RCK2G6886GU2JRRS....',
    '...CRI568U1118617KRO....',
    '...COV15251187857GCRJ...',
    '...CU821UPPDU1168UKRJ...',
    '...J8UU66111KK8688ECBE..',
    '..E6828OO155OOUU82PODE..',
    '..EG8U3RPIIICROU886ABH..',
    '..AB8UJOSOIOCSSE51FAAA..',
    'HEGB84SEEOPPCJESO8JCCPKS',
    '.CCF63PPPRRRRPPC58GOCPC.',
    '...TM3ORRRRRRRCO3BMFFH..',
    '...TNMGORRRRRRPKGFABB.S.',
    '...HFF1FGOTSSSOM5BFB2E..',
    '..HB6F76SCTSHRH51F6626E.',
    '..BK8B2NACPPCP9MUG218UEJ',
    '.JJ826MNNPOOCS9NAB67D7.K',
    '.SKD74T9CRQQRRHATJ66LLKO',
    '.ODVVPOTRQRQQQO9CPGBLVD.',
    '.ILVVLHERQCPCRSASO6V1VO.',
    '..OPDKHHPRRRRPHHHJBVD8KS',
    '.....HTTSSSSSSTTTHM4L4..',
    '.....RCOSSSSSSSPCRO.....',
    '......CCRRRRRRRCC.......',
    '........OPO.OCO.........',
    '.........T9.TT..........',
  ],
  run1: [
    '.................SEHS........',
    '................SS...S.......',
    '..............PRRCC..SS......',
    '..........EJJJCRCPPO.........',
    '........HK48KCRCOCEJGS.......',
    '.......EI444OQRSCIKJGKJ......',
    '......HDC544KROCO4U6U8UJ.....',
    '......JD7514CQSRII88188LJ....',
    '......K18114CCOOK4657UDPI....',
    '.....E411118OCPIK863UB315E...',
    '.....E411118POO54444KO311J...',
    '.....H4181UFKA25444OOCI71J...',
    '.....E844KMAANFB14UOCCOD5J...',
    '.....J64GOIPIPG433PSSTOLKS...',
    '..THEG844KPCCPG33ORRCOPOS....',
    'JSHHFU888UGMEEJK3ORRRRQC.....',
    '.JKU48U62186FMGJ3OCRRRRR.....',
    'KI1118BB118BGGMEKORRRRRP.....',
    'PLD77885116GGMISUDJKOS.......',
    'PPLLLD7775BBMWPKNMJMK........',
    'CPPPPLLLL2BCC9SAAANSCC.......',
    'CCCVPLVD86JQROPSAAHSRR.......',
    'PPCP5V71UOOOH9TKKHHSCC.......',
    '.OPOUP44EH9AAAAHRPST.........',
    '.O7OKKSPSSHAAAA9CQCI.........',
    'DDVVJ.SCRSHHHAAATCRRC........',
    'VCC7GA9TCRSTSSSHSSTTTT.......',
    'OOKEEGEEOCRPSSHHTHSCRC.......',
    '.....OPCCCPCRCRCRRRCPO.......',
    '............PCCOPOS..........',
    '............SCOS.............',
    '............TTT..............',
  ],
  run2: [
    '.............................',
    '.................JSHS........',
    '................SJ...S.......',
    '..............RRPP...........',
    '..........HEJJRRCCP..........',
    '........HJ44OCROCOJJE........',
    '.......S4444CQCOR4UG6J.......',
    '......ELL44UCRSCJU6688J......',
    '......JLL514CCORO3U1187K.....',
    '.....H11111OROPK336L15LPJ....',
    '.....F81111KCSCK42U4KK17K....',
    '.....J181117POPU8U43OO114E...',
    '.....J1414BFGELU4U3ORC758J...',
    '.....JUUJEEAAMF45UOPRCILKE...',
    '....E684OCRCCOG35OPSTCOIOS...',
    'JSHHM6888GJCPSK3OORRKROS.....',
    'JGKJU81U886FMPJ43OCRCRR......',
    'OO111166818GFOKJ3OCRRRR......',
    'LDD75668116GGGEEJOCRRRC......',
    'PLLLDD555UGBGJPOJDKKO........',
    'VVVPPLDD7BBJHSPA9OO4K........',
    'CCCCVLLL66KRCHEEASSOO........',
    'LCCLLV16KPPRCPOEAHSR.........',
    '.PDFL75KSTTH99THHTSRC........',
    '.S73EOOSSSHAAAAHSSJO.........',
    'JIVLS.ORPSSAAEAACRCCC........',
    'DVVKEANORCHSHAHHSSSSSS.......',
    'KOJSKKEEPRCSSSSSTHSCRC.......',
    '.....OCCCPCRCOSSSPRRCO.......',
    '........OTTCCRRRRCPO.........',
    '..........TOCPCRO............',
    '..............TTT............',
  ],
  run3: [
    '.............................',
    '.................JSSH........',
    '................SJ...S.......',
    '..............RRPP....S......',
    '..........EJJJRRCCP..........',
    '........HK34OCROCOJJJ........',
    '.......SO444CQCOC4UG6J.......',
    '......ELP414CRSCJU6688J......',
    '......JLD514RCOCO32588DO.....',
    '.....H11111OROPK486L85LPE....',
    '.....G81111KCSCK4244KK15K....',
    '.....J181135POPU4U43PO114E...',
    '.....J1414GFGEDU4U3ORCI71J...',
    '.....JUUJEEEEMF85KOOCCILJS...',
    '....JBU4KCRCCIK3IOCPHCIOJS...',
    'SS.EM6188GJPIE43ICRRKROS.....',
    'EEKK4888U8UGMSJ3IPRRRRR......',
    'KI18116B188BFEG3KCRRRRR......',
    'LDD7526111BGFGEJ4CRRRRC......',
    'PLLLLD7554FBBJKMDOSJS........',
    'VPPPPLDD7BJOEHAALOTOS........',
    'CCCCVPLDUBOQSTAAOOOTCR.......',
    'OPC7LP82KPPCHHSSCS9TPR.......',
    '.DLB4I5JSTTAHCRCQRSTSP.......',
    '.S7LGSOPSSHAHPCORQCO.........',
    'KLVLJ.ORCSSHHAATORCCO........',
    'OVVKGAASRCSSHHEHSSSSOO.......',
    '.SH.JOJEORRSSSSTTTORRC.......',
    '......CCCCCRRCPPCCRCC........',
    '..........STPCCCPOOS.........',
    '...........T.SPCO............',
    '..............9TT............',
  ],
  jump: [
    '..........SSS...........',
    '........SSPRCCRR........',
    '.......COCCCCCCRRC......',
    '......CCOOBGJBBKCRR.....',
    '.....CCOUB6886G2KPRC....',
    '.....PI7UUU188U684PRR...',
    '....OO78727548581LJCRK..',
    '....J8821UVLI877216ORO..',
    '...SB828U4511JU868USRIJ.',
    '...E688UPO375OJ8218ECKJ.',
    '...E411PROIIIRP3U18CPDJ.',
    '...E45ORRPOLPRROU185AUJ.',
    '..9GU5OOPCPOCSSS43UMMFE.',
    '..SLGOORRRRRRRRPO4KOGMH.',
    '.OCPPCORRRRRRRROKOCCRPE.',
    '...SCPSSRRRRRRCSEPCOOCCS',
    '...SSHTTTPPCCCS9HEPGBMS.',
    '...SJF99HCTSTCTTTAAG2JO.',
    '..SJ66KGECOPPP9AAFG6UJO.',
    '..KGU2BBGOTHPSTGGBU814E.',
    '..SKD11UORRRRPEGB6155BG.',
    '..K4LL5ORQQQQRTOI8177JJ.',
    '.OPLVVFCRRCCRRAEP57LLIO.',
    '..PDP3AORRCCRPAAEDLVVLO.',
    '..PIPHHSPCCCPSHHHOVVLO..',
    '...OS99TSSSSSTTHTEVLLOS.',
    '....CCPPSTTTSSSSOOOLO...',
    '.....PCRCCCCRCCRCPOKS...',
    '.........PPSCCTSHJIPJ...',
    '..........T9.STSSJPO....',
    '.................SL3E...',
    '..................JGT...',
  ],
  dead: [
    '................................',
    '................................',
    '................................',
    '................................',
    '................................',
    '................................',
    '................................',
    '................................',
    '................................',
    '................................',
    '................................',
    '................................',
    '........HJJJJJH.................',
    '..HKJCRRCKKUU3LJ................',
    '.S.CCCCCRRROU1PDJ...............',
    'J..CCOOCOCRC85113J..............',
    'S.CPG6UPPPORCU4114E.............',
    '..K6BGU83CCORK1111J.............',
    '.EBU1183LUOCCP43334E............',
    '.J2111L8814POOJB448JS...........',
    '.L1LI451631D4AEEEJU6ESS.........',
    '.I1P74K3341UFEOCCK6U6GJSE.......',
    'J56555COO433BOCPJU6B285JKK......',
    'J86OIICRCOI3KCSFJU335D7DSO......',
    'SB6OLIRRRRO34CSKBGEAAM5LLO......',
    'SKUJOORROOOOJSOHPHAAAAADPOS.....',
    'SG2BSORRRCO4ETAACAAAAASSPLI.....',
    'SSG2ERRRRRK1AAASCAHAASSOPJ......',
    '..SSFKCCS9KJ9AHPSHHSSHORS..J7E..',
    '....JUHSS9HEHAHSCCCPPCCOEAHDCK..',
    '...KKK.RRSSCOTSPCRCTSSOCPJFUVV5E',
    '..........PRRO...PS9........JOS.',
  ],
};

const ROWS: Record<MarioHeroSize, PoseSet> = { big: BIG_ROWS, small: SMALL_ROWS };

function spriteFromRows(rows: string[]): Sprite {
  const h = rows.length;
  const w = rows[0].length;
  const px = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const row = rows[y];
    if (row.length !== w) throw new Error('mario hero rows must be rectangular');
    for (let x = 0; x < w; x++) {
      const index = ROLES.indexOf(row[x]);
      if (index > 0) px[y * w + x] = index;
    }
  }
  return { w, h, px, dx: 0, dy: 0 };
}

const SPRITES = new Map<string, Sprite>();
function spriteFor(size: MarioHeroSize, pose: MarioHeroPose): Sprite {
  const key = size + ':' + pose;
  let sprite = SPRITES.get(key);
  if (!sprite) {
    const rows = ROWS[size][pose] ?? ROWS[size].idle;
    sprite = spriteFromRows(rows);
    SPRITES.set(key, sprite);
  }
  return sprite;
}

/** 由 FSM 的 power / className 决定形态与动作姿态。
 *
 *  className 是 FullScreenMario 自己维护的 token 表（'player normal large running one'、
 *  'jumping'、'skidding'、'crouching'、'dead'…），所以跑跳节奏与移动速度天然同步。 */
export function heroPoseFor(power: number, className: string): { size: MarioHeroSize; pose: MarioHeroPose } {
  const tokens = String(className || '').split(/\s+/);
  const has = (token: string): boolean => tokens.includes(token);
  if (has('dead')) return { size: 'small', pose: 'dead' };
  let size: MarioHeroSize = power >= 2 ? 'big' : 'small';
  if (has('shrooming')) {
    // 吃蘑菇的变身闪烁：在大小两形态间交替。
    size = has('shrooming1') || has('shrooming3') ? 'small' : 'big';
  }
  let pose: MarioHeroPose = 'idle';
  if (has('jumping')) pose = 'jump';
  else if (has('crouching')) pose = size === 'big' ? 'crouch' : 'idle';
  else if (has('skidding')) pose = 'run3';
  else if (has('paddling')) pose = 'jump';
  else if (has('climbing')) pose = 'idle';
  else if (has('one')) pose = 'run1';
  else if (has('two')) pose = 'run2';
  else if (has('three')) pose = 'run3';
  else if (has('running')) pose = 'run2';
  if (pose === 'crouch' && size === 'small') pose = 'idle';
  return { size, pose };
}

/** 精灵画的时候朝右；FSM 的 flipHoriz 为真表示面朝左（moveleft 是兜底）。 */
export function heroFacesLeft(flipHoriz: unknown, moveleft: unknown): boolean {
  if (typeof flipHoriz === 'boolean') return flipHoriz;
  return !!moveleft;
}

const FRAMES = new Map<string, MarioHeroFrame>();

/** 取当前形态/动作/色板的缓存帧对象（同步、零分配，供每帧绘制调用）。 */
export function marioHeroFrame(power: number, className: string): MarioHeroFrame {
  const { size, pose } = heroPoseFor(power, className);
  const look: MarioHeroLook = power >= 3 && pose !== 'dead' ? 'fire' : 'normal';
  const key = size + ':' + pose + ':' + look;
  let frame = FRAMES.get(key);
  if (!frame) {
    frame = {
      size,
      pose,
      look,
      sprite: spriteFor(size, pose),
      palette: look === 'fire' ? FIRE_PALETTE : NORMAL_PALETTE,
    };
    FRAMES.set(key, frame);
  }
  return frame;
}
